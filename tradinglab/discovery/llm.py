"""OpenAI-compatible client for the discovery engine: NVIDIA's hosted Nemotron by default, or any local server
that speaks the same API (Ollama, LM Studio, llama.cpp, vLLM) via LLM_BASE_URL / LLM_MODEL. Standard library only (urllib). Every HTTP attempt, retries
included, first takes a slot of the app-wide limiter (agent_slots: ≤ 30 per minute, shared with the web app)
and counts against the run's budget (≤ 60 requests by default)."""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from typing import Callable

NVIDIA_BASE = "https://integrate.api.nvidia.com/v1"
URL = NVIDIA_BASE + "/chat/completions"
RETRY_DELAYS = (1, 2, 4)
DEFAULT_MODELS = (("nvidia/nemotron-3-ultra-550b-a55b", 55), ("nvidia/nemotron-3.5-super-vl-120b-a12b", 50))
LOCAL_TIMEOUT = 300  # a home GPU/CPU can take minutes per answer

TAKE_SLOT_SQL = """
  with s as (
    update agent_slots set used_at = now()
     where slot = (select slot from agent_slots where used_at <= now() - interval '60 seconds'
                    order by used_at limit 1 for update skip locked)
    returning slot)
  insert into agent_requests (provider) select %s from s returning id"""


class BudgetExhausted(RuntimeError):
    pass


class Unavailable(RuntimeError):
    pass


class LlmClient:
    def __init__(self, api_key: str | None, take_slot: Callable[[], bool], budget: int = 60, models=DEFAULT_MODELS,
                 sleep: Callable[[float], None] = time.sleep, opener=urllib.request.urlopen, slot_wait_s: float = 75,
                 base_url: str = NVIDIA_BASE):
        self.api_key, self.take_slot, self.budget, self.models = api_key, take_slot, budget, models
        self.sleep, self.opener, self.slot_wait_s = sleep, opener, slot_wait_s
        self.url = base_url.rstrip("/") + "/chat/completions"
        self.nvidia = "integrate.api.nvidia.com" in base_url
        self.used = 0

    @property
    def label(self) -> str:
        return self.models[0][0]

    def _slot(self) -> None:
        if self.used >= self.budget:
            raise BudgetExhausted(f"presupuesto de {self.budget} peticiones agotado")
        waited = 0.0
        while not self.take_slot():  # the limiter is full: wait for a slot instead of exceeding 30/min
            if waited >= self.slot_wait_s:
                raise Unavailable("limitador lleno")
            self.sleep(2)
            waited += 2
        self.used += 1

    def complete(self, messages: list[dict], max_tokens: int = 4000) -> str:
        last = "sin respuesta"
        for model, timeout in self.models:
            for attempt in range(len(RETRY_DELAYS) + 1):
                self._slot()
                payload = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": 0.5}
                if self.nvidia:  # hidden reasoning ate the whole token budget on NVIDIA's endpoint
                    payload["chat_template_kwargs"] = {"enable_thinking": False}
                headers = {"Content-Type": "application/json"}
                if self.api_key:
                    headers["Authorization"] = f"Bearer {self.api_key}"
                req = urllib.request.Request(self.url, data=json.dumps(payload).encode(), method="POST", headers=headers)
                try:
                    with self.opener(req, timeout=timeout) as res:
                        data = json.loads(res.read())
                    text = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
                    text = re.sub(r"<think>[\s\S]*?</think>", "", text).strip()
                    if text:
                        return text
                    last = f"{model}: respuesta vacía"
                    break
                except urllib.error.HTTPError as e:
                    last = f"{model}: HTTP {e.code}"
                    if e.code in (429, 502, 503, 504) and attempt < len(RETRY_DELAYS):
                        self.sleep(RETRY_DELAYS[attempt])
                        continue
                    break
                except (urllib.error.URLError, TimeoutError, OSError) as e:
                    last = f"{model}: {type(e).__name__}"
                    break
        raise Unavailable(last)


NvidiaClient = LlmClient  # old name, kept for callers and tests


def client_from_env(env, take_slot: Callable[[], bool]) -> LlmClient | None:
    """NVIDIA by default; LLM_BASE_URL switches to a local/self-hosted OpenAI-compatible server (no key needed).
    LLM_MODEL is a comma-separated list: the first is the main model, the rest are fallbacks."""
    base = (env.get("LLM_BASE_URL") or "").strip()
    key = env.get("LLM_API_KEY") or env.get("NVIDIA_API_KEY")
    if not base and not key:
        return None
    names = [m.strip() for m in (env.get("LLM_MODEL") or "").split(",") if m.strip()]
    if base and not names:
        raise ValueError("LLM_BASE_URL necesita LLM_MODEL (por ejemplo qwen3:14b en Ollama).")
    timeout = int(env.get("LLM_TIMEOUT") or (LOCAL_TIMEOUT if base else 55))
    models = tuple((m, timeout) for m in names) if names else DEFAULT_MODELS
    budget = int(env.get("DISCOVERY_REQUEST_BUDGET", 60) or 60)
    return LlmClient(key, take_slot, budget=budget, models=models, base_url=base or NVIDIA_BASE)


def parse_json(text: str):
    """The first JSON object or array in the text (tolerates ``` fences and prose around it)."""
    clean = re.sub(r"```(?:json)?", "", text)
    starts = [i for i in (clean.find("{"), clean.find("[")) if i >= 0]
    end = max(clean.rfind("}"), clean.rfind("]"))
    if not starts or end <= min(starts):
        raise ValueError("no JSON")
    return json.loads(clean[min(starts): end + 1])
