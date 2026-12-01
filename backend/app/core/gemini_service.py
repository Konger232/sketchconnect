"""
Thin wrapper around google.generativeai enforcing structured JSON output
(design doc, Section 3, "Schema enforcement"): responseSchema +
responseMimeType="application/json" so Gemini can't drift into narrative
or code responses.
"""
import json
import os
from pathlib import Path

import google.generativeai as genai

from google.api_core.exceptions import ResourceExhausted
from PIL import Image
from config import DEBUG, GEMINI_MODEL

USE_MOCK_GEMINI = os.getenv("USE_MOCK_GEMINI", "false").lower() == "true"
# One mock file per call type: mockdata/mock_<mock_name>.json
MOCK_DIR = Path(__file__).parent / "mockdata"

# Gemini's own filters, on every call (content safety, December 1, 2026):
# the strictest setting for harassment, hate and dangerous content; medium
# for sexual content, so feedback on a figure drawing or a nude statue
# still comes. Our own checks run after (feedback_guard.py).
SAFETY_SETTINGS = [
    {"category": "HARM_CATEGORY_HARASSMENT", "threshold": "BLOCK_LOW_AND_ABOVE"},
    {"category": "HARM_CATEGORY_HATE_SPEECH", "threshold": "BLOCK_LOW_AND_ABOVE"},
    {"category": "HARM_CATEGORY_DANGEROUS_CONTENT", "threshold": "BLOCK_LOW_AND_ABOVE"},
    {"category": "HARM_CATEGORY_SEXUALLY_EXPLICIT", "threshold": "BLOCK_MEDIUM_AND_ABOVE"},
]


class GeminiBlockedError(Exception):
    """Gemini's filters stopped the answer. Callers take their usual failure
    path (plan read: "Tap Done to try again"; critique: "Feedback isn't
    ready")."""


def response_text(response) -> str:
    """The answer's text, or GeminiBlockedError when the filters stopped it
    (the old library raises ValueError; the new one returns no text)."""
    try:
        text = response.text
    except ValueError:
        text = None
    if not text:
        reason = None
        try:
            reason = (getattr(response, "prompt_feedback", None) and response.prompt_feedback.block_reason) \
                or response.candidates[0].finish_reason
        except Exception:
            pass
        print(f"Gemini: no answer ({reason})")
        raise GeminiBlockedError(str(reason))
    return text


def _configure():
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not set — see backend/.env.example")
    genai.configure(api_key=api_key)


def _mock_gemini_response(mock_name: str):
    raw_text = (MOCK_DIR / f"mock_{mock_name}.json").read_text()
    result = json.loads(raw_text)
    return result, raw_text


def call_gemini_json_with_raw(
    prompt: str,
    response_schema: dict,
    image: Image.Image | list[Image.Image | None] | None = None,
    mock_name: str = "plan_read",
    thinking: str | None = None,
) -> tuple[dict, str]:
    """Return the raw Gemini response to the GUI.
    `thinking` ("minimal", "low", "medium", "high") caps how long Gemini 3
    thinks before answering. Unset, it thinks at "high", its default. The
    setting is only in the newer google-genai library, so a call that sets
    it goes through that library (_generate_with_thinking).
    `image` is one image or a list of them (e.g. the critique's coaching
    composite + final sketch), sent after the prompt in list order; None
    entries are skipped. The prompt should say which image is which.
    In mock mode, `mock_name` picks the mock file that matches this call."""
    if USE_MOCK_GEMINI:
        result, raw_text = _mock_gemini_response(mock_name)
        if DEBUG:
            _print_request(mock_name, prompt, response_schema, 0, mock=True)
            print(f"[Gemini {mock_name}] mock response:\n" + raw_text)
            print("=" * 80 + "\n")
        return result, raw_text

    _configure()
    model = genai.GenerativeModel(
        GEMINI_MODEL,
        generation_config={
            "response_mime_type": "application/json",
            "response_schema": response_schema,
        },
        safety_settings=SAFETY_SETTINGS,
    )
    images = image if isinstance(image, list) else [image]
    images = [im for im in images if im is not None]
    contents = [prompt, *images]

    # Every call type (plan read, critique, kit reading)
    # funnels through here. With DEBUG=true in .env, the whole request and
    # response print in the uvicorn terminal (config.DEBUG).
    if DEBUG:
        _print_request(mock_name, prompt, response_schema, len(images))

    try:
        response = (_generate_with_thinking(contents, response_schema, thinking) if thinking
                    else model.generate_content(contents))
    except ResourceExhausted as exc:
        raise GeminiQuotaExceededError(
            "Gemini API quota exceeded. Try again later."
        ) from exc 

    raw_text = response_text(response).strip()

    if DEBUG:
        print(f"[Gemini {mock_name}] raw response:\n" + raw_text)
    _print_token_usage(response, mock_name)
    if DEBUG:
        print("=" * 80 + "\n")

    text = raw_text
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
        text = text.strip()
    return json.loads(text), raw_text


def _generate_with_thinking(contents, response_schema: dict, level: str):
    """One call through google-genai, with a thinking level. Same key
    (GEMINI_API_KEY), model and schema as the old path. Its 429 is raised
    as ResourceExhausted, so the caller handles both paths the same way."""
    from google import genai as genai_new
    from google.genai import errors, types
    client = genai_new.Client(api_key=os.environ.get("GEMINI_API_KEY"))
    try:
        return client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=response_schema,
                thinking_config=types.ThinkingConfig(thinking_level=level),
                safety_settings=SAFETY_SETTINGS,
            ),
        )
    except errors.ClientError as exc:
        if exc.code == 429:
            raise ResourceExhausted(str(exc)) from exc
        raise


def _print_request(name: str, prompt: str, response_schema: dict, image_count: int, mock: bool = False) -> None:
    """DEBUG only: the full request, as sent. Plain print(), not logging,
    so it shows up directly in the uvicorn --reload terminal."""
    print("\n" + "=" * 80)
    print(f"[Gemini {name}] model: {'mock' if mock else GEMINI_MODEL}")
    print(f"[Gemini {name}] images sent: {image_count}")
    print(f"[Gemini {name}] prompt sent:\n" + prompt)
    print(f"[Gemini {name}] response_schema sent:\n" + json.dumps(response_schema, indent=2))
    print("=" * 80)


def _print_token_usage(response, name: str = "call") -> None:
    """
    Actual token counts Gemini billed for this call (images included), from
    the response's usage_metadata. `cached` is the part of the prompt Gemini
    served from its cache -- how much the fixed opening of a prompt is
    saving. Fields a model doesn't report print as "n/a".
    """
    usage = getattr(response, "usage_metadata", None)
    if usage is None:
        print(f"[Gemini {name}] token usage: not reported")
        return

    def field(name):
        value = getattr(usage, name, None)
        return "n/a" if value is None else value

    print(
        f"[Gemini {name}] token usage: "
        f"prompt={field('prompt_token_count')} "
        f"(cached={field('cached_content_token_count')}), "
        f"response={field('candidates_token_count')}, "
        f"thinking={field('thoughts_token_count')}, "
        f"total={field('total_token_count')}"
    )


def call_gemini_json(
    prompt: str,
    response_schema: dict,
    image: Image.Image | list[Image.Image | None] | None = None,
    mock_name: str = "plan_read",
) -> dict:
    """Existing public shape — parsed dict only. Unchanged for every
    caller that doesn't need the raw text (Critique, kit reading)."""
    parsed, _raw_text = call_gemini_json_with_raw(prompt, response_schema, image, mock_name)
    return parsed


class GeminiQuotaExceededError(Exception):
    """Raise when Gemini's free-tier daily quota is used up."""
    pass