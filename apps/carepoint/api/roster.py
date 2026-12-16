"""The staff roster: the hospital's values for the attributes of its clinicians.

LumoAuth stores these values as trusted user attributes, and each ABAC policy
reads them there. LumoAuth lets only a signed-in administrator write them, and
it has no route that lists the attributes of another person. This module holds
what the hospital's staff system would hold.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List

from lumoauth import LumoAuth

from gdpr import PATIENT_RECORDS

STAFF: List[Dict[str, Any]] = [
    {
        "key": "elena",
        "name": "Dr. Elena Rossi",
        "user_id": os.environ.get("CLINICIAN_ELENA_USER_ID", ""),
        "attributes": {
            "department": "cardiology",
            "care_team": "cardiology-ward-a",
            "on_shift": True,
            "break_glass_eligible": True,
        },
        "stored": False,
    },
    {
        "key": "marcus",
        "name": "Dr. Marcus Cole",
        "user_id": os.environ.get("CLINICIAN_MARCUS_USER_ID", ""),
        "attributes": {
            "department": "oncology",
            "care_team": "oncology-ward-b",
            "on_shift": False,
            "break_glass_eligible": False,
        },
        "stored": False,
    },
]


def list_staff() -> List[Dict[str, Any]]:
    return [{k: v for k, v in person.items() if k != "user_id"} for person in STAFF]


def store_person(lumo: LumoAuth, person: Dict[str, Any]) -> None:
    for slug, value in person["attributes"].items():
        lumo.abac.set_user_attribute(person["user_id"], slug, value)
    person["stored"] = True


def store_records(lumo: LumoAuth) -> int:
    for record_id, record in PATIENT_RECORDS.items():
        for slug, value in record["attributes"].items():
            lumo.abac.set_resource_attribute("patient_record", record_id, slug, value)
    return len(PATIENT_RECORDS)


def set_shift(lumo: LumoAuth, key: str, on_shift: bool) -> Dict[str, Any]:
    person = next((p for p in STAFF if p["key"] == key), None)
    if person is None or not person["user_id"]:
        raise KeyError(key)
    lumo.abac.set_user_attribute(person["user_id"], "on_shift", on_shift)
    person["attributes"]["on_shift"] = on_shift
    return person
