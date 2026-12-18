"""Approve the new computers that are in your inventory. Every other computer
keeps waiting, and its records stay on it.

    python coding-agents/enroll-computers/python/approve.py
"""
import os

import requests

base = os.environ.get("LUMOAUTH_URL", "https://app.lumoauth.dev")
tether = f"{base}/orgs/{os.environ['LUMOAUTH_ORG_ID']}/api/v1/admin/tether"
inventory = {name.strip() for name in os.environ["INVENTORY"].split(",")}

session = requests.Session()
session.headers["X-API-Key"] = os.environ["LUMOAUTH_API_KEY"]


def call(method, path, **options):
    response = session.request(method, tether + path, **options)
    if not response.ok:
        # A key that is not valid gets error_description, every other refusal a message.
        answer = response.json()
        raise SystemExit(f"{method} {path}: {answer.get('message') or answer.get('error_description')}")
    return response.json()


# Read the whole list first: an approved computer leaves it, so the pages shift.
waiting, page = [], 1
while True:
    answer = call("GET", "/devices", params={"status": "pending", "limit": 100, "page": page})
    waiting += answer["data"]
    if not answer["pagination"]["hasNextPage"]:
        break
    page += 1
print(f"{len(waiting)} waiting for approval")

for device in waiting:
    # A real inventory has the serial number too. Compare that one when you have it.
    if device["hostname"] not in inventory:
        print(f"{device['hostname']} ({device['os']}): not in the inventory, still waits")
        continue
    data = call("POST", f"/devices/{device['id']}/approve")["data"]
    tools = [tool["tool"] for tool in data["tools"] if tool["state"] == "connected"]
    print(f"{data['hostname']} ({data['os']}): {data['status']}, connected tools: {', '.join(tools) or 'none'}")
