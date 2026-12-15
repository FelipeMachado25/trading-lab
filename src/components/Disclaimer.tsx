export const DISCLAIMER = "Simulación educativa. No es asesoramiento financiero.";

export function Disclaimer() {
  return (
    <p role="note" className="font-mono text-[11px] text-warn">
      {DISCLAIMER}
    </p>
  );
}
