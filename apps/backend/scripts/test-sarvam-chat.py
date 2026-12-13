import os
from pathlib import Path

from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

env_file = Path(__file__).resolve().parents[1] / ".env"
if not os.environ.get("SARVAM_API_KEY") and env_file.is_file():
    for line in env_file.read_text(encoding="utf-8-sig").splitlines():
        name, _, value = line.partition("=")
        if name.strip() == "SARVAM_API_KEY":
            os.environ["SARVAM_API_KEY"] = value.strip().strip("'\"")
            break

key = os.environ.get("SARVAM_API_KEY")
if not key:
    raise SystemExit("Set SARVAM_API_KEY in apps/backend/.env first.")

client = SarvamAI(api_subscription_key=key)
try:
    response = client.chat.completions(
        model="sarvam-105b-conversations",
        messages=[{"role": "user", "content": "What is the capital of India? Answer in one sentence."}],
    )
except ApiError as error:
    raise SystemExit(f"Sarvam chat request failed (HTTP {error.status_code}).") from None

print(response.choices[0].message.content)
