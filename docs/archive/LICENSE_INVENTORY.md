> **[HISTORICAL ARCHIVE — Source Revision `5538385` / Benchmark Core SHA-256 `d9585f789275bfc977a5911f0d85e8b367bf1a04663247487ca099a7b9955201`]**
> Preserved verbatim from the frozen 2,700-run benchmark revision for audit and reproducibility. Do not treat historical test counts in this archive as validation of post-refactoring architectural changes; see `docs/BENCHMARK_REPRODUCIBILITY.md` and `docs/PROPOSAL_TRACEABILITY.md` for current validation.

# Third-Party Package Licenses, Software Versions & Safety Scope (`Proposal §5.4`)

**Project Title:** Integrated Optimization of Order Preparation and Conveyor Flow in Multi-Zone Warehouses  
**Project License:** MIT ([`LICENSE`](../LICENSE))  
**Audit Date:** 2026-11-28  
**Runtime Environment:** `Python 3.14.6` (`CPython`), `Node v26.12.1`, `npm 11.20.0`, `macOS-27.2.1-arm64`

---

## 1. Architectural Zero-Dependency Core Guarantee

- **`packages/warehouse_core/`** (physical simulation, resources, reservations, `ScheduleBuilder`, `B1–P1` policies, standard synchronous GWO, integrated local search, Equation 1 evaluator, duration predictors, telemetry, artifacts) and **`experiments/analyze.py`** + **`experiments/generate_figures.py`** use **100% pure Python Standard Library** (PSF-2.0 license) with **zero external runtime dependencies**.

---

## 2. Python Environment Package Inventory (`apps/api/.venv`)

Extracted verbatim from installed package metadata (`importlib.metadata`):

| Package | Installed Version | License | Role |
|---|---:|---|---|
| `fastapi` | `0.141.1` | MIT | REST & WebSocket API server (`apps/api/`) |
| `starlette` | `1.7.0` | BSD-3-Clause | ASGI toolkit underlying FastAPI |
| `uvicorn` | `0.46.0` | BSD-3-Clause | ASGI server |
| `uvloop` | `0.23.0` | MIT | Fast asyncio event loop |
| `websockets` | `17.2` | BSD-3-Clause | WebSocket protocol support |
| `pydantic` | `2.13.5` | MIT | Strict v2.0 wire contract validation (`packages/contracts/`) |
| `pydantic_core` | `2.46.5` | MIT | Pydantic validation core |
| `annotated-types` | `0.8.0` | MIT | Type constraints metadata |
| `annotated-doc` | `0.0.5` | MIT | Documentation annotations |
| `anyio` | `4.15.1` | MIT | Async concurrency layer |
| `click` | `8.5.0` | BSD-3-Clause | Uvicorn CLI |
| `h11` | `0.16.0` | MIT | HTTP/1.1 protocol |
| `httptools` | `0.8.0` | MIT | HTTP parser for Uvicorn |
| `python-dotenv` | `1.2.4` | BSD-3-Clause | Environment variable loading |
| `PyYAML` | `6.0.3` | MIT | YAML support |
| `watchfiles` | `1.3.0` | MIT | Dev file reloader |
| `typing_extensions` | `4.16.0` | PSF-2.0 | Typing backports |
| `typing-inspection` | `0.4.4` | MIT | Runtime typing utilities |
| `sniffio` | `1.3.1` | MIT OR Apache-2.0 | Async library detection |
| `idna` | `3.20` | BSD-3-Clause | Internationalized domain names |
| `certifi` | `2026.7.22` | MPL-2.0 | Root CA bundle |
| `truststore` | `0.10.4` | MIT | OS TLS trust store |
| `httpx` / `httpcore` | `0.28.1` / `1.0.9` | BSD-3-Clause | FastAPI `TestClient` HTTP layer |
| `httpx2` / `httpcore2` | `2.13.1` / `2.13.1` | BSD-3-Clause | HTTP client transport |
| `pytest` | `9.1.1` | MIT | Automated test runner |
| `pluggy` | `1.6.0` | MIT | Pytest plugin framework |
| `iniconfig` | `2.3.0` | MIT | Pytest config parser |
| `packaging` | `26.3` | Apache-2.0 OR BSD-2-Clause | Version parsing |
| `Pygments` | `2.21.0` | BSD-2-Clause | Test traceback highlighting |
| `openai` / `jiter` | `3.24.0` / `0.17.0` | Apache-2.0 / MIT | Legacy `#warehouse` copilot module only (unused by `#research`) |

---

## 3. Frontend Direct Package Inventory (`apps/web/package.json` & `package-lock.json`)

Extracted verbatim from `apps/web/package-lock.json`:

| Scope | Package | Locked Version | License | Role |
|---|---|---:|---|---|
| Runtime | `react` | `18.3.1` | MIT | Component UI framework |
| Runtime | `react-dom` | `18.3.1` | MIT | Browser DOM renderer |
| Runtime | `three` | `0.169.0` | MIT | WebGL 3D rendering engine |
| Runtime | `@react-three/fiber` | `8.18.0` | MIT | React renderer for Three.js |
| Runtime | `@react-three/drei` | `9.122.0` | MIT | 3D scene helpers (Html, Line, OrbitControls) |
| Runtime | `@react-three/postprocessing` | `2.19.1` | MIT | Legacy `#warehouse` scene effects |
| Runtime | `zustand` | `5.0.15` | MIT | Lightweight client snapshot store |
| Runtime | `playwright` | `1.62.1` | Apache-2.0 | Legacy UI validation tooling |
| Dev | `typescript` | `5.9.3` | Apache-2.0 | Static type checking (`tsc --noEmit`) |
| Dev | `vite` | `5.4.21` | MIT | Frontend dev server & production bundler |
| Dev | `@vitejs/plugin-react` | `4.7.0` | MIT | React JSX transform |
| Dev | `vitest` | `4.1.11` | MIT | Frontend unit/regression test runner |
| Dev | `@types/react`, `@types/react-dom`, `@types/three` | `18.3.31`, `18.3.7`, `0.169.0` | MIT | TypeScript type definitions |

All dependencies use permissive open-source licenses (`MIT`, `BSD-2/3-Clause`, `Apache-2.0`, `PSF-2.0`, `MPL-2.0`) compatible with academic Capstone publication and MIT licensing.

---

## 4. Data Privacy, Physical Safety & Compute Resource Assessment (`Proposal §5.4`)

1. **Zero Personal or Proprietary Data:** All experiments (`experiments/scenarios/`, `experiments/calibration/`, `experiments/results/final_v1/`) use strictly synthetic, seed-generated order arrivals, durations, and equipment interruptions containing zero personal data and zero proprietary Amazon/Cainiao records.
2. **Physical Safety Scope Disclaimer:** WareTwin enforces hard simulation-level physical invariants every tick (`assert_invariants`: safe carrier separation across all merges & exit clearance, finite local buffer & consolidation capacities, atomic whole-order admission, strict 1-to-1 item/carrier conservation, exclusive resource ownership, complete-order arrival before packing). Per Proposal §5.4, these checks validate software scheduling logic strictly within the modeled discrete-time simulation assumptions and **do not substitute for physical safety certification, PLC interlocks, or regulatory approval in a real warehouse facility**.
3. **Compute & Energy Discipline:** Unnecessary full-factorial sweeps were avoided via staged experimental design (pilot calibration on 5 disjoint seeds first, runtime profiling yielding `2.47×–4.88×` speedup before final execution, frozen `B=12` budget, and resumable deduplicated batches completing all `2,700` final runs in `36.6 min`).
