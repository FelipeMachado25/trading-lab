"""Prompts of the discovery engine (Spanish, like the whole UI)."""
from __future__ import annotations

import json

from tradinglab.formula import reference

LANGUAGE = f"""Lenguaje de fórmulas (lista cerrada; cualquier otra cosa se rechaza):
- Única serie: close (cierre diario). Números con punto decimal (0.05), parámetros de "params", + - * /, < > <= >= == !=, and, or, not, paréntesis.
- Funciones:
{reference()}
- Los parámetros se escriben por su nombre tal cual (fast), nunca como params.fast.
- Periodos (n) y factores (k): un número o un parámetro, nunca una expresión. Periodos enteros 1–260. Fórmulas ≤ 400 caracteres.
- "entry": condición para estar dentro de un activo; "exit": condición para salir (null = sale cuando entry deja de cumplirse).
- Cada activo es una porción igual de la cartera, solo en largo; se opera en la apertura siguiente con comisión y deslizamiento.
- Como mucho 3 parámetros; "grid" con ≤ 20 combinaciones que incluya el valor de "params"."""

RULES = """Cómo se juzga una señal:
1. Con los datos anteriores al último año: no puede caer más de un 20 % ni hacer menos de 20 operaciones; el walk-forward
   (elige parámetros con 2 años, examina 6 meses, avanza) debe ganar a SPY y superar el umbral de puntos y de Sharpe.
2. El último año está reservado: solo se usa al final, con los parámetros ya fijados, y debe ganar a SPY con margen.
3. El umbral sube a medida que se prueban más señales.
4. Si pasa, entra "en prueba" con el 5 % de la cartera del agente; tras 20 días hábiles asciende si gana a SPY y no se degrada."""


def discover(n: int, history: dict, th: dict) -> list[dict]:
    explore = max(1, n - max(1, n // 2))
    system = f"""Eres el investigador cuantitativo del motor de descubrimiento del Trading Lab (simulación educativa).
Propón {n} señales NUEVAS de trading diario, distintas entre sí y de las ya probadas.

Tienes la MEMORIA del motor (lo que aprendió de sus propias pruebas):
- "lecciones": conclusiones de las pruebas anteriores. Respétalas.
- "familias": cada familia (el conjunto de indicadores que usa una fórmula) con cuántas veces se probó y cuántas pasaron.
- "familiasAgotadas": PROHIBIDAS. Una propuesta de estas familias se descarta sin evaluarla.
- "casiPasan": las fórmulas que más se acercaron a SPY. Puedes mutarlas.
- "ganadoras": fórmulas que SÍ pasan este mismo filtro.

Reparto obligatorio:
- {n - explore} propuesta(s): variación de una "ganadora" o de una "casiPasan" (otros parámetros, un filtro añadido o
  quitado, otro periodo). Di en "idea" de cuál parte y qué cambias.
- {explore} propuesta(s): una familia que no esté en "familias" o que se haya probado poco, nunca una agotada.

{RULES}
Umbral actual: puntos ≥ {th['minScore']}, Sharpe walk-forward ≥ {th['minWfSharpe']}, margen sobre SPY en el año reservado > {th['minHoldoutExcess']:.4f}.

{LANGUAGE}

Responde SOLO con JSON: {{"proposals": [{{"name": "...", "idea": "...", "entry": "...", "exit": "... o null", "params": {{}}, "grid": {{}}}}]}}
Nombre corto y una idea en español claro para un principiante."""
    return [{"role": "system", "content": system},
            {"role": "user", "content": "MEMORIA DEL MOTOR:\n" + json.dumps(history, ensure_ascii=False, default=str)}]


def improve(signal: dict, th: dict) -> list[dict]:
    system = f"""Eres el investigador cuantitativo del Trading Lab. Mejora UNA señal activa proponiendo exactamente
1 variación (de parámetros o de fórmula) que pueda rendir mejor o caer menos sin dejar de ser simple.

{RULES}
Umbral actual: puntos ≥ {th['minScore']}, Sharpe walk-forward ≥ {th['minWfSharpe']}.

{LANGUAGE}

Responde SOLO con JSON: {{"name": "...", "idea": "...", "entry": "...", "exit": "... o null", "params": {{}}, "grid": {{}}}}"""
    return [{"role": "system", "content": system},
            {"role": "user", "content": "SEÑAL ACTIVA:\n" + json.dumps(signal, ensure_ascii=False)}]


def summarize(summary: dict) -> list[dict]:
    system = """Resume en español claro, para un principiante, lo que hizo hoy el motor de descubrimiento del Trading Lab:
qué probó, qué ascendió, qué retiró y por qué, y cómo va la cartera del agente frente a SPY. Máximo 180 palabras.
Usa listas con "-" y negrita con **texto**. No des órdenes ni consejos de inversión: es una simulación educativa."""
    return [{"role": "system", "content": system}, {"role": "user", "content": json.dumps(summary, ensure_ascii=False)}]
