"""Run a batch of permission checks, and wait each time that LumoAuth answers
429 Too Many Requests.

    python operations/rate-limits/python/batch.py
"""
import os
import random
import sys
import time

from lumoauth import LumoAuth, LumoAuthRateLimitError

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
lumo = LumoAuth()

calls = int(os.environ.get("CALLS", "20"))
max_attempts = 5

answered = 0
waits = 0
for call in range(1, calls + 1):
    for attempt in range(1, max_attempts + 1):
        try:
            # users.view is a built-in permission, so the batch needs no role.
            lumo.permissions.check("users.view", user_id=os.environ["USER_ID"])
            answered += 1
            break
        except LumoAuthRateLimitError as error:
            # Any other error is not a reason to wait, so only this one is caught.
            if attempt == max_attempts:
                print(f"call {call}: still 429 after {max_attempts} attempts")
                break
            # Retry-After is the number of seconds that LumoAuth asks you to wait.
            # Without it, wait 1, 2, 4, 8 seconds. The random part stops many
            # clients from trying again at the same moment.
            hint = error.retry_after
            wait = (hint if hint is not None else 2 ** (attempt - 1)) + random.random() * 0.5
            waits += 1
            told = "no Retry-After" if hint is None else f"Retry-After {hint:g} s"
            print(f"call {call}: 429, {told}, waiting {wait:.1f} s")
            time.sleep(wait)

print(f"{answered} of {calls} calls answered, {waits} waits")
if answered < calls:
    sys.exit(1)
