from __future__ import annotations

from dataclasses import dataclass, field, asdict
import math


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


@dataclass(frozen=True)
class ZoneConfig:
    id: str
    entry_m: float
    robots: int = 2
    buffer_slots: int = 4
    pick_distance_m: float = 6.0


@dataclass(frozen=True)
class Config:
    tick_s: float = 0.5
    zones: tuple[ZoneConfig, ...] = field(default_factory=lambda: tuple(
        ZoneConfig(f"Z{i + 1}", i * 12.0) for i in range(4)))
    robot_speed_mps: float = 1.5
    pick_s: float = 3.0
    drop_s: float = 1.0
    preparation_cv: float = 0.0
    belt_length_m: float = 48.0
    belt_speed_mps: float = 1.0
    carrier_length_m: float = 0.8
    safe_gap_m: float = 0.6
    consolidation_slots: int = 16
    packing_stations: int = 2
    packing_s: float = 8.0
    packing_per_item_s: float = 1.0
    commitment_s: float = 2.0
    replan_s: float = 15.0
    planning_horizon_s: float = 120.0
    reservation_horizon_s: float = 1200.0
    battery_tasks: int = 20
    charge_s: float = 20.0

    def __post_init__(self):
        positive = ("tick_s", "robot_speed_mps", "pick_s", "drop_s", "belt_length_m",
                    "belt_speed_mps", "carrier_length_m", "safe_gap_m", "packing_s",
                    "replan_s", "planning_horizon_s", "reservation_horizon_s", "charge_s")
        for name in positive:
            value = getattr(self, name)
            if not _is_number(value) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"{name} must be finite and positive")
        for name in ("consolidation_slots", "packing_stations", "battery_tasks"):
            value = getattr(self, name)
            if type(value) is not int or value < 1:
                raise ValueError(f"{name} must be a positive integer")
        for name in ("preparation_cv", "packing_per_item_s", "commitment_s"):
            value = getattr(self, name)
            if not _is_number(value) or not math.isfinite(value) or value < 0:
                raise ValueError(f"{name} must be finite and nonnegative")
        if self.carrier_length_m > self.belt_length_m + 1e-12:
            raise ValueError("carrier_length_m must not exceed belt_length_m")
        if self.reservation_horizon_s < self.tick_s - 1e-12:
            raise ValueError("reservation_horizon_s must be at least tick_s")
        # Fixed-timestep belt resolution (CFL): one step must not leap across a full safety envelope.
        if self.belt_speed_mps * self.tick_s > self.carrier_length_m + self.safe_gap_m + 1e-12:
            raise ValueError("belt_speed_mps * tick_s must not exceed carrier_length_m + safe_gap_m")
        if not self.zones or len({z.id for z in self.zones}) != len(self.zones):
            raise ValueError("zones must have unique IDs")
        for z in self.zones:
            if not isinstance(z.id, str) or not z.id or z.id.strip() != z.id or ":" in z.id:
                raise ValueError("zone id must be a non-empty identifier without ':' or surrounding whitespace")
            if not _is_number(z.entry_m) or not math.isfinite(z.entry_m) or not 0 <= z.entry_m < self.belt_length_m:
                raise ValueError("zone entry must lie on belt")
            if type(z.robots) is not int or type(z.buffer_slots) is not int or min(z.robots, z.buffer_slots) < 1:
                raise ValueError("zone robots/buffer_slots must be positive integers")
            if not _is_number(z.pick_distance_m) or not math.isfinite(z.pick_distance_m) or z.pick_distance_m <= 0:
                raise ValueError("pick distance must be positive")

    @classmethod
    def from_dict(cls, data: dict) -> Config:
        if not isinstance(data, dict):
            raise ValueError("config must be a mapping")
        data = dict(data)
        if "zones" in data:
            if not isinstance(data["zones"], (list, tuple)):
                raise ValueError("zones must be a sequence")
            data["zones"] = tuple(ZoneConfig(**z) for z in data["zones"])
        return cls(**data)

    def to_dict(self) -> dict:
        return asdict(self)
