import asyncio
from io import BytesIO
import json
from pathlib import Path
import re
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from contracts.research import (
    BatchExperimentRequest,
    CatalogResponse,
    Command,
    CreateArena,
    CreateSession,
    SaveCaseRequest,
    SessionFrame,
)
from warehouse_core.policies import INTERRUPTION_MODES, INTERRUPTION_MODE_SPECS, POLICIES, POLICY_SPECS
from warehouse_core.prediction import PREDICTORS
from warehouse_core.telemetry.artifacts import save_run
from app.guard import origin_allowed
from .reporting import (
    build_session_report,
    export_report_csv,
    export_report_json,
    export_report_pdf,
    export_report_svg,
    list_saved_cases,
    save_live_case,
)
from .diagnostics import list_available_scenarios, list_warehouse_profiles
from .sessions import SessionRegistry, ROOT

_SAFE_SVG_NAME = re.compile(r"^[A-Za-z0-9_-]+\.svg$")


def _render_report_response(report: dict, fmt: str, filename_base: str) -> Response:
    if fmt == "json":
        return Response(
            export_report_json(report),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.json"'},
        )
    if fmt == "csv":
        return Response(
            export_report_csv(report),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.csv"'},
        )
    if fmt == "svg":
        return Response(
            export_report_svg(report),
            media_type="image/svg+xml",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.svg"'},
        )
    if fmt == "pdf":
        return Response(
            export_report_pdf(report),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename_base}.pdf"'},
        )
    raise HTTPException(400, f"unsupported export format: {fmt}")


def create_router(registry: SessionRegistry):
    router = APIRouter(prefix="/api/research", tags=["coordination experiments"])

    def get(sid):
        if sid not in registry.sessions:
            raise HTTPException(404, "unknown session")
        return registry.sessions[sid]

    def get_arena(aid):
        if aid not in registry.arenas.arenas:
            raise HTTPException(404, "unknown arena")
        return registry.arenas.arenas[aid]

    @router.get("/catalog", response_model=CatalogResponse)
    async def catalog():
        return CatalogResponse(
            schema_version="2.0",
            policies=list(POLICIES),
            policy_details=[spec.to_dict() for spec in POLICY_SPECS],
            interruption_modes=list(INTERRUPTION_MODES),
            interruption_mode_details=[spec.to_dict() for spec in INTERRUPTION_MODE_SPECS],
            predictors=list(PREDICTORS),
            scenarios=list_available_scenarios(ROOT),
            warehouse_profiles=list_warehouse_profiles(),
        )

    @router.get("/results/large_warehouse_v1")
    async def large_warehouse_results():
        analysis_path = ROOT / "docs/results/large_warehouse_v1_analysis.json"
        if not analysis_path.is_file():
            return {
                "available": False,
                "detail": "Large warehouse v1 experimental campaign artifact (docs/results/large_warehouse_v1_analysis.json) is not present yet.",
            }
        return {
            "available": True,
            "profile": "large_warehouse_v1",
            "analysis": json.loads(analysis_path.read_text(encoding="utf-8")),
        }

    @router.get("/results")
    async def verified_results():
        analysis_path = ROOT / "docs/results/final_analysis.json"
        if not analysis_path.is_file():
            return {
                "available": False,
                "detail": "Verified final analysis artifact (docs/results/final_analysis.json) is not present yet.",
                "figures": [],
            }
        data = json.loads(analysis_path.read_text(encoding="utf-8"))
        fig_dir = ROOT / "docs/results/figures"
        figures = sorted(p.name for p in fig_dir.glob("*.svg")) if fig_dir.is_dir() else []
        return {"available": True, "analysis": data, "figures": figures}

    @router.get("/results/figures/{filename}")
    async def verified_figure(filename: str):
        if not _SAFE_SVG_NAME.match(filename):
            raise HTTPException(400, "invalid figure filename")
        path = ROOT / "docs/results/figures" / filename
        if not path.is_file():
            raise HTTPException(404, "figure not found")
        return Response(path.read_bytes(), media_type="image/svg+xml")

    @router.post("/sessions", response_model=SessionFrame, status_code=201)
    async def create(body: CreateSession):
        try:
            return (await registry.create(body)).frame()
        except (ValueError, TypeError) as error:
            raise HTTPException(400, str(error)) from error

    @router.get("/sessions/{sid}", response_model=SessionFrame)
    async def state(sid: str):
        session = get(sid)
        async with session.lock:
            return session.frame()

    @router.get("/sessions/{sid}/diagnostics")
    async def session_diagnostics(sid: str):
        session = get(sid)
        async with session.lock:
            return session.diagnostics_payload()

    @router.post("/sessions/{sid}/commands", response_model=SessionFrame)
    async def command(sid: str, body: Command):
        try:
            return await get(sid).command(body)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @router.delete("/sessions/{sid}", status_code=204)
    async def delete(sid: str):
        get(sid)
        await registry.delete(sid)

    @router.get("/sessions/{sid}/export")
    async def export(sid: str):
        session = get(sid)
        async with session.lock:
            with tempfile.TemporaryDirectory(prefix="waretwin-export-") as tmp:
                directory = Path(tmp) / "run"
                save_run(session.engine, directory, session.version)
                (directory / "commands.jsonl").write_text("".join(json.dumps(c) + "\n" for c in session.commands))
                output = BytesIO()
                with ZipFile(output, "w", ZIP_DEFLATED) as archive:
                    for path in sorted(directory.iterdir()):
                        archive.write(path, path.name)
                return Response(
                    output.getvalue(),
                    media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="waretwin-{sid}.zip"'},
                )

    @router.get("/sessions/{sid}/report")
    async def session_report(sid: str, format: str = Query(default="json", pattern="^(json|csv|svg|pdf)$")):
        session = get(sid)
        async with session.lock:
            report = build_session_report(session)
        return _render_report_response(report, format, f"waretwin-session-{sid[:8]}")

    @router.post("/sessions/{sid}/save-case", status_code=201)
    async def save_case(sid: str, body: SaveCaseRequest):
        session = get(sid)
        async with session.lock:
            try:
                return await asyncio.to_thread(save_live_case, session, body)
            except (ValueError, OSError) as error:
                raise HTTPException(400, str(error)) from error

    @router.get("/cases")
    async def cases():
        return {"cases": await asyncio.to_thread(list_saved_cases)}

    # ------------------------------------------------------------------
    # Multi-Model Synchronized Comparison Arena (Module 6)
    # ------------------------------------------------------------------
    @router.post("/arenas", status_code=201)
    async def create_arena(body: CreateArena):
        try:
            arena = await registry.arenas.create(body)
            return arena.frame()
        except (ValueError, TypeError) as error:
            raise HTTPException(400, str(error)) from error

    @router.get("/arenas/{aid}")
    async def get_arena_state(aid: str):
        arena = get_arena(aid)
        async with arena.lock:
            return arena.frame()

    @router.post("/arenas/{aid}/commands")
    async def arena_command(aid: str, body: Command):
        try:
            return await get_arena(aid).command(body)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error

    @router.get("/arenas/{aid}/diagnostics/{lane_key:path}")
    async def arena_lane_diagnostics(aid: str, lane_key: str):
        arena = get_arena(aid)
        async with arena.lock:
            try:
                return arena.lane_diagnostics(lane_key)
            except ValueError as error:
                raise HTTPException(404, str(error)) from error

    @router.delete("/arenas/{aid}", status_code=204)
    async def delete_arena(aid: str):
        get_arena(aid)
        await registry.arenas.delete(aid)

    # ------------------------------------------------------------------
    # Multi-Seed Batch Experiment Center & Reports (Module 8)
    # ------------------------------------------------------------------
    @router.post("/batch", status_code=202)
    async def start_batch(body: BatchExperimentRequest):
        try:
            job = registry.batches.start(body)
            return job.to_dict()
        except (ValueError, TypeError) as error:
            raise HTTPException(400, str(error)) from error

    @router.get("/batch")
    async def list_batches():
        return {"jobs": registry.batches.list_jobs()}

    @router.get("/batch/{job_id}")
    async def get_batch(job_id: str):
        job = registry.batches.get(job_id)
        if job is None:
            raise HTTPException(404, "unknown batch job")
        return job.to_dict()

    @router.get("/batch/{job_id}/report")
    async def batch_report(job_id: str, format: str = Query(default="json", pattern="^(json|csv|svg|pdf)$")):
        job = registry.batches.get(job_id)
        if job is None:
            raise HTTPException(404, "unknown batch job")
        return _render_report_response(job.to_dict(), format, f"waretwin-{job_id}")

    @router.websocket("/sessions/{sid}/stream")
    async def stream(ws: WebSocket, sid: str):
        if sid not in registry.sessions or not origin_allowed(ws.headers.get("origin")):
            await ws.close(code=1008)
            return
        await ws.accept()
        session = get(sid)
        previous = -1
        try:
            while sid in registry.sessions:
                async with session.lock:
                    frame = session.frame() if session.revision != previous else None
                if frame is not None:
                    previous = frame["revision"]
                    await ws.send_json(frame)
                # Receive with a timeout to detect disconnection even while the simulator is paused.
                try:
                    message = await asyncio.wait_for(ws.receive(), timeout=0.1)
                    if message["type"] == "websocket.disconnect":
                        break
                except asyncio.TimeoutError:
                    pass
        except (WebSocketDisconnect, RuntimeError):
            pass

    return router
