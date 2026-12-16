"use client";
import { useEffect, useState } from "react";
import { formatDate, inr } from "@/lib/client";

export function CopyButton({ text, label = "Copy link", className = "btn secondary small" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          window.prompt("Copy this link:", text);
        }
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 5000);
    return () => clearTimeout(t);
  }, [message, onDone]);
  if (!message) return null;
  return (
    <div className="toast" role="status">
      {message}
    </div>
  );
}

export function Dialog({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

export function GroupFacts({ date, budget, organizerName, occasion }: { date: string | null; budget: number | null; organizerName: string; occasion: string }) {
  return (
    <div className="facts">
      <span>🎉 <strong>{occasion}</strong></span>
      {date && <span>📅 <strong>{formatDate(date)}</strong></span>}
      <span>💰 <strong>{budget ? `Budget ${inr(budget)}` : "No budget set"}</strong></span>
      <span>👤 Organised by <strong>{organizerName}</strong></span>
    </div>
  );
}
