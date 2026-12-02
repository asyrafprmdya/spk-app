"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import PriceMap from "./PriceMap";
import { ahp, modelParams, phones, ranges } from "@/lib/data";
import { CR_LIMIT, EQUAL, PAIRS, TEMPLATES, toMatrix } from "@/lib/ahp";
import { predictAlt } from "@/lib/multi";
import type { UserAlt } from "@/lib/multi";
import { predictSegment } from "@/lib/predict";
import type { Prediction } from "@/lib/predict";
import { validateInput } from "@/lib/recommend";
import { normalizeWeights, topsis } from "@/lib/topsis";
import type { Bounds, PhoneInput, Segment } from "@/lib/types";

type FieldDef = {
  k: string;
  l: string;
  u: string;
  min: number;
  max: number;
  step: number;
  req: boolean;
  group: "perf" | "screen" | "power";
};

const FIELDS: readonly FieldDef[] = [
  { k: "ram", l: "RAM", u: "GB", min: 2, max: 16, step: 1, req: true, group: "perf" },
  { k: "storage", l: "Penyimpanan", u: "GB", min: 16, max: 512, step: 16, req: true, group: "perf" },
  { k: "cpu", l: "Skor CPU", u: "AnTuTu", min: 33298, max: 538809, step: 1000, req: true, group: "perf" },
  { k: "gpu", l: "Skor GPU", u: "AnTuTu", min: 6591, max: 979908, step: 1000, req: true, group: "perf" },
  { k: "camera", l: "Kamera utama", u: "MP", min: 5, max: 200, step: 1, req: true, group: "screen" },
  { k: "ppi", l: "Ketajaman layar", u: "PPI", min: 203, max: 643, step: 1, req: true, group: "screen" },
  { k: "refreshRate", l: "Refresh rate", u: "Hz", min: 60, max: 165, step: 1, req: true, group: "screen" },
  { k: "frontCamera", l: "Kamera depan", u: "MP", min: 2, max: 60, step: 1, req: false, group: "screen" },
  { k: "displaySize", l: "Ukuran layar", u: "inci", min: 5.1, max: 8.03, step: 0.01, req: false, group: "screen" },
  { k: "battery", l: "Baterai", u: "mAh", min: 2800, max: 7000, step: 100, req: true, group: "power" },
  { k: "price", l: "Harga rilis", u: "USD", min: 80, max: 2199, step: 5, req: true, group: "power" },
  { k: "charge", l: "Daya charging", u: "W", min: 5, max: 240, step: 5, req: false, group: "power" },
];

const SPEC_GROUPS = [
  { id: "perf" as const, code: "A. Performa & Memori" },
  { id: "screen" as const, code: "B. Layar & Kamera" },
  { id: "power" as const, code: "C. Baterai & Harga" },
];

type Vals = Record<string, string>;
type FlowStep = 1 | 2 | 3 | 4;
type ViewKey = "start" | FlowStep | "proof";
type DeskModal = "guide" | "dataset" | null;

const SEGS: Segment[] = ["Mid-range", "Flagship", "Budget"];
const ALL_SEGS: Segment[] = ["Budget", "Mid-range", "Flagship"];
const COLOR: Record<Segment, string> = { Budget: "var(--budget)", "Mid-range": "var(--mid)", Flagship: "var(--flag)" };
const LET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const COLS = ["nama", ...FIELDS.map((x) => x.k)];
const PAGE_SIZE = 10;

const SAATY_SIMPLE = [9, 7, 5, 3, 1, 1 / 3, 1 / 5, 1 / 7, 1 / 9];
const RI_7 = 1.32;

const SAATY_LEGEND = [
  { n: "1", label: "Sama Penting" },
  { n: "3", label: "Sedikit Lebih" },
  { n: "5", label: "Lebih Kuat" },
  { n: "7", label: "Sangat Kuat" },
  { n: "9", label: "Mutlak" },
];

const MODEL_STEPS = [
  { text: "Menyiapkan vektor 11 fitur & imputasi median...", pct: 28 },
  { text: "Menjalankan 150 pohon keputusan Random Forest...", pct: 68 },
  { text: "Menyusun tabel hasil pelabelan kelas...", pct: 98 },
];

const RANK_STEPS = [
  { text: "Menormalisasi matriks alternatif & bobot Saaty...", pct: 46 },
  { text: "Menghitung solusi ideal & peringkat TOPSIS...", pct: 98 },
];

const CONFETTI_BITS = [
  { left: "6%", color: "#facc15", delay: "0s" },
  { left: "16%", color: "#22d3ee", delay: "0.4s" },
  { left: "27%", color: "#ffffff", delay: "0.9s" },
  { left: "38%", color: "#facc15", delay: "0.2s" },
  { left: "51%", color: "#4ade80", delay: "0.7s" },
  { left: "63%", color: "#22d3ee", delay: "1.1s" },
  { left: "74%", color: "#facc15", delay: "0.5s" },
  { left: "86%", color: "#ffffff", delay: "1.3s" },
  { left: "94%", color: "#4ade80", delay: "0.8s" },
];

const PAIR_INDEX = new Map<string, number>(PAIRS.map(([i, j], k) => [`${i}-${j}`, k]));

const blank = (): Vals => Object.fromEntries(FIELDS.map((f) => [f.k, ""]));
const f = (n: number, d = 2) => n.toFixed(d).replace(".", ",");
const pct = (n: number, d = 0) => f(n * 100, d) + "%";
const toInput = (v: Vals) => Object.fromEntries(FIELDS.map((fl) => [fl.k, v[fl.k].trim() === "" ? null : Number(v[fl.k])])) as unknown as PhoneInput;
const scrollTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
const timeStamp = () =>
  new Date().toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

function PixelPhoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="3" y="1" width="6" height="10" fill="#111111" />
      <rect x="4" y="2" width="4" height="7" fill="#22d3ee" />
      <rect x="4" y="2" width="1" height="3" fill="#ffffff" />
      <rect x="5" y="9" width="2" height="1" fill="#facc15" />
    </svg>
  );
}

function PixelTrophyIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="3" y="1" width="6" height="5" fill="#facc15" />
      <rect x="1" y="2" width="2" height="2" fill="#eab308" />
      <rect x="9" y="2" width="2" height="2" fill="#eab308" />
      <rect x="4" y="2" width="1" height="2" fill="#ffffff" />
      <rect x="4" y="6" width="4" height="1" fill="#ca8a04" />
      <rect x="5" y="7" width="2" height="2" fill="#eab308" />
      <rect x="3" y="9" width="6" height="2" fill="#111111" />
      <rect x="4" y="9" width="4" height="1" fill="#facc15" />
    </svg>
  );
}

function PixelChipIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="3" y="3" width="6" height="6" fill="#000080" />
      <rect x="4" y="4" width="4" height="4" fill="#22d3ee" />
      <rect x="5" y="5" width="2" height="2" fill="#facc15" />
      <rect x="4" y="1" width="1" height="2" fill="#111111" />
      <rect x="7" y="1" width="1" height="2" fill="#111111" />
      <rect x="4" y="9" width="1" height="2" fill="#111111" />
      <rect x="7" y="9" width="1" height="2" fill="#111111" />
      <rect x="1" y="4" width="2" height="1" fill="#111111" />
      <rect x="1" y="7" width="2" height="1" fill="#111111" />
      <rect x="9" y="4" width="2" height="1" fill="#111111" />
      <rect x="9" y="7" width="2" height="1" fill="#111111" />
    </svg>
  );
}

function PixelFileIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="2" y="1" width="6" height="10" fill="#ffffff" />
      <rect x="8" y="3" width="2" height="8" fill="#ffffff" />
      <rect x="2" y="1" width="6" height="1" fill="#111111" />
      <rect x="2" y="10" width="8" height="1" fill="#111111" />
      <rect x="2" y="1" width="1" height="10" fill="#111111" />
      <rect x="9" y="3" width="1" height="8" fill="#111111" />
      <rect x="7" y="1" width="1" height="3" fill="#111111" />
      <rect x="7" y="3" width="3" height="1" fill="#111111" />
      <rect x="4" y="5" width="4" height="1" fill="#000080" />
      <rect x="4" y="7" width="4" height="1" fill="#000080" />
    </svg>
  );
}

function PixelDbIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="2" y="2" width="8" height="2" fill="#facc15" />
      <rect x="2" y="5" width="8" height="2" fill="#22d3ee" />
      <rect x="2" y="8" width="8" height="2" fill="#008040" />
      <rect x="1" y="2" width="1" height="8" fill="#111111" />
      <rect x="10" y="2" width="1" height="8" fill="#111111" />
      <rect x="2" y="1" width="8" height="1" fill="#111111" />
      <rect x="2" y="4" width="8" height="1" fill="#111111" />
      <rect x="2" y="7" width="8" height="1" fill="#111111" />
      <rect x="2" y="10" width="8" height="1" fill="#111111" />
    </svg>
  );
}

function PixelBotIcon({ size = 20 }: { size?: number }) {
  return (
    <svg className="px-svg clippy-bot" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="5" y="1" width="2" height="1" fill="#facc15" />
      <rect x="5" y="2" width="2" height="1" fill="#111111" />
      <rect x="2" y="3" width="8" height="6" fill="#000080" />
      <rect x="3" y="4" width="6" height="4" fill="#22d3ee" />
      <rect x="4" y="5" width="1" height="2" fill="#111111" />
      <rect x="7" y="5" width="1" height="2" fill="#111111" />
      <rect x="4" y="9" width="4" height="2" fill="#111111" />
    </svg>
  );
}

function PixelWarnIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="px-svg" width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="5" y="1" width="2" height="2" fill="#b91c1c" />
      <rect x="4" y="3" width="4" height="2" fill="#b91c1c" />
      <rect x="3" y="5" width="6" height="2" fill="#b91c1c" />
      <rect x="2" y="7" width="8" height="2" fill="#b91c1c" />
      <rect x="1" y="9" width="10" height="2" fill="#b91c1c" />
      <rect x="5" y="4" width="2" height="3" fill="#ffffff" />
      <rect x="5" y="8" width="2" height="1" fill="#ffffff" />
    </svg>
  );
}

function PixelFlagIcon() {
  return (
    <svg className="px-svg runner-flag" width="22" height="26" viewBox="0 0 11 13" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="2" y="1" width="1" height="11" fill="#111111" />
      <rect x="1" y="11" width="3" height="1" fill="#111111" />
      <rect x="3" y="1" width="2" height="2" fill="#111111" />
      <rect x="5" y="1" width="2" height="2" fill="#ffffff" />
      <rect x="7" y="1" width="2" height="2" fill="#111111" />
      <rect x="3" y="3" width="2" height="2" fill="#ffffff" />
      <rect x="5" y="3" width="2" height="2" fill="#111111" />
      <rect x="7" y="3" width="2" height="2" fill="#ffffff" />
      <rect x="3" y="5" width="2" height="2" fill="#111111" />
      <rect x="5" y="5" width="2" height="2" fill="#ffffff" />
      <rect x="7" y="5" width="2" height="2" fill="#111111" />
    </svg>
  );
}

function PixelRunnerSprite({ progressPct }: { progressPct: number }) {
  const clamped = Math.max(12, Math.min(96, progressPct));
  return (
    <div className="runner-stage" aria-hidden="true">
      <div className="runner-ground-ticks" />
      <PixelFlagIcon />
      <div className="runner-actor" style={{ left: `${clamped}%` }}>
        <div className="px-particles">
          <span className="px-p p1" />
          <span className="px-p p2" />
          <span className="px-p p3" />
          <span className="px-p p4" />
          <span className="px-p p5" />
          <span className="px-p p6" />
        </div>

        <div className="runner-bob">
          <svg className="px-svg runner-pose-a" width="34" height="34" viewBox="0 0 12 12" shapeRendering="crispEdges">
            <rect x="5" y="1" width="3" height="1" fill="#ef4444" />
            <rect x="3" y="1" width="2" height="1" fill="#facc15" />
            <rect x="5" y="2" width="3" height="2" fill="#fed7aa" />
            <rect x="7" y="2" width="1" height="1" fill="#111111" />
            <rect x="4" y="4" width="4" height="3" fill="#000080" />
            <rect x="5" y="4" width="2" height="2" fill="#22d3ee" />
            <rect x="8" y="4" width="2" height="1" fill="#fed7aa" />
            <rect x="2" y="5" width="2" height="1" fill="#fed7aa" />
            <rect x="4" y="7" width="4" height="1" fill="#111111" />
            <rect x="7" y="8" width="2" height="1" fill="#111111" />
            <rect x="8" y="9" width="2" height="1" fill="#ef4444" />
            <rect x="3" y="8" width="2" height="1" fill="#111111" />
            <rect x="2" y="9" width="2" height="1" fill="#ef4444" />
          </svg>

          <svg className="px-svg runner-pose-b" width="34" height="34" viewBox="0 0 12 12" shapeRendering="crispEdges">
            <rect x="5" y="1" width="3" height="1" fill="#ef4444" />
            <rect x="2" y="2" width="3" height="1" fill="#facc15" />
            <rect x="5" y="2" width="3" height="2" fill="#fed7aa" />
            <rect x="7" y="2" width="1" height="1" fill="#111111" />
            <rect x="4" y="4" width="4" height="3" fill="#000080" />
            <rect x="5" y="4" width="2" height="2" fill="#22d3ee" />
            <rect x="3" y="4" width="1" height="2" fill="#fed7aa" />
            <rect x="8" y="5" width="1" height="2" fill="#fed7aa" />
            <rect x="4" y="7" width="4" height="1" fill="#111111" />
            <rect x="5" y="8" width="2" height="2" fill="#111111" />
            <rect x="5" y="10" width="3" height="1" fill="#ef4444" />
            <rect x="3" y="8" width="1" height="1" fill="#111111" />
          </svg>
        </div>
      </div>
    </div>
  );
}

function AnimNum({
  value,
  decimals = 0,
  suffix = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
}) {
  const [shown, setShown] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const startVal = prevRef.current;
    const endVal = value;
    prevRef.current = endVal;
    if (Math.abs(endVal - startVal) < 1e-7) {
      setShown(endVal);
      return;
    }
    let raf = 0;
    const duration = 380;
    const t0 = performance.now();

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(startVal + (endVal - startVal) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else setShown(endVal);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const formatted = decimals === 0 ? String(Math.round(shown)) : shown.toFixed(decimals).replace(".", ",");
  return (
    <>
      {formatted}
      {suffix}
    </>
  );
}

const snapSimple = (v: number) =>
  SAATY_SIMPLE.reduce((b, s) => (Math.abs(Math.log(s / v)) < Math.abs(Math.log(b / v)) ? s : b), SAATY_SIMPLE[0]);

const saatyShort = (v: number) => (v >= 1 ? String(Math.round(v)) : `1/${Math.round(1 / v)}`);

const formatRecip = (v: number) => {
  if (Math.abs(v - Math.round(v)) < 1e-6) return String(Math.round(v));
  return v.toFixed(4);
};

const saatyIndex = (v: number) => {
  let best = 0;
  let diff = Infinity;
  SAATY_SIMPLE.forEach((s, i) => {
    const d = Math.abs(s - v);
    if (d < diff) {
      diff = d;
      best = i;
    }
  });
  return best;
};

const saatyLabel = (v: number, a: string, b: string) => {
  if (Math.abs(v - 1) < 1e-6) return `${a} dan ${b} sama penting (skala 1)`;
  if (v > 1) return `Kamu menilai ${a} ${Math.round(v)}× lebih penting daripada ${b}`;
  const inv = Math.round(1 / v);
  return `Kamu menilai ${b} ${inv}× lebih penting daripada ${a}`;
};

function friendlyTag(key: string, raw: string): string | null {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return null;
  if (key === "cpu") return n < 150000 ? "Harian" : n < 320000 ? "Menengah" : "Flagship";
  if (key === "gpu") return n < 130000 ? "Ringan" : n < 380000 ? "Gaming" : "Berat";
  if (key === "ppi") return n < 360 ? "Standar" : n < 440 ? "Tajam" : "Sangat tajam";
  if (key === "refreshRate") return n < 90 ? "Standar" : n < 120 ? "Halus" : "Sangat mulus";
  if (key === "price") return n < 250 ? "Terjangkau" : n < 600 ? "Menengah" : "Premium";
  return null;
}

function computeAhpMetrics(pairs: number[]) {
  const m = toMatrix(pairs);
  const n = m.length;
  let w = Array<number>(n).fill(1 / n);
  for (let it = 0; it < 200; it++) {
    const y = m.map((r) => r.reduce((s, a, j) => s + a * w[j], 0));
    const t = y.reduce((a, b) => a + b, 0);
    w = y.map((v) => v / t);
  }
  const aw = m.map((r) => r.reduce((s, a, j) => s + a * w[j], 0));
  const lambdaMax = aw.reduce((s, v, i) => s + v / w[i], 0) / n;
  const ci = Math.max(0, (lambdaMax - n) / (n - 1));
  const cr = ci / RI_7;
  return { weights: w, lambdaMax, ci, cr, consistent: cr <= CR_LIMIT };
}

function analyzeSimple(pairs: number[]) {
  const base = computeAhpMetrics(pairs);
  const { weights: w, cr } = base;

  let bestK = 0;
  let bestErr = -1;
  let bestSuggest = pairs[0];

  PAIRS.forEach(([i, j], k) => {
    const target = snapSimple(w[i] / w[j]);
    if (Math.abs(pairs[k] - target) < 1e-6) return;
    const err = Math.abs(Math.log(pairs[k] / (w[i] / w[j])));
    if (err > bestErr) {
      bestErr = err;
      bestK = k;
      bestSuggest = target;
    }
  });

  if (cr > CR_LIMIT && bestErr < 0) {
    let minCr = cr;
    PAIRS.forEach((_, k) => {
      for (const cand of SAATY_SIMPLE) {
        if (Math.abs(pairs[k] - cand) < 1e-6) continue;
        const trial = pairs.slice();
        trial[k] = cand;
        const nextCr = computeAhpMetrics(trial).cr;
        if (nextCr < minCr) {
          minCr = nextCr;
          bestK = k;
          bestSuggest = cand;
        }
      }
    });
  }

  const [wi, wj] = PAIRS[bestK];
  return {
    ...base,
    worst: { k: bestK, i: wi, j: wj, suggest: bestSuggest },
  };
}

function autoFixConsistent(pairs: number[]): number[] {
  let cur = pairs.map(snapSimple);
  const initial = analyzeSimple(cur);
  if (initial.consistent) return cur;

  const snappedAll = PAIRS.map(([i, j]) => snapSimple(initial.weights[i] / initial.weights[j]));
  if (computeAhpMetrics(snappedAll).consistent) return snappedAll;

  for (let step = 0; step < 30; step++) {
    const an = analyzeSimple(cur);
    if (an.consistent) return cur;
    cur = cur.map((x, idx) => (idx === an.worst.k ? an.worst.suggest : x));
  }
  return cur;
}

function preparePresetPairs(rawPairs: number[]): number[] {
  return autoFixConsistent(rawPairs.map(snapSimple));
}

function fromPhone(p: (typeof phones)[number], name: string): UserAlt {
  const rec = p as unknown as Record<string, number | null>;
  const input = Object.fromEntries(FIELDS.map((fl) => [fl.k, rec[fl.k] ?? null])) as unknown as PhoneInput;
  return { uid: `t${p.id}`, name, srcId: p.id, input };
}

function templateAlts(): UserAlt[] {
  const seen = new Set<string>();
  const out: UserAlt[] = [];
  for (const p of phones) {
    if (p.segment === "Mid-range" && p.price !== null && p.price >= 280 && p.price <= 420 && !seen.has(p.brand)) {
      seen.add(p.brand);
      out.push(fromPhone(p, `Kandidat ${LET[out.length]} (${p.brand})`));
      if (out.length === 3) break;
    }
  }
  return out;
}

function downloadTemplate() {
  const ex = [
    ["Contoh A", 8, 256, 250000, 300000, 64, 395, 120, 16, 6.7, 5000, 320, 45],
    ["Contoh B", 12, 256, 400000, 550000, 50, 440, 144, 32, 6.8, 5500, 520, 67],
  ];
  const csv = [COLS.join(","), ...ex.map((r) => r.join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "template-alternatif.csv";
  a.click();
}

interface LabeledEntry {
  key: string;
  uid: string | null;
  name: string;
  spec: string;
  predictedClass: Segment;
  probability: number;
  ambiguous: boolean;
  values: number[];
}

interface PhoneSpecs {
  ram: number;
  storage: number;
  battery: number;
  camera: number;
  price: number;
}

interface RankedRow {
  key: string;
  uid: string | null;
  name: string;
  sub: string;
  predictedClass: Segment | null;
  closeness: number;
  rank: number;
  specs: PhoneSpecs;
}

interface LogEntry {
  time: string;
  msg: string;
}

const mm = (v: number, b: Bounds) => (v - b.min) / (b.max - b.min);

function userMetricValues(i: PhoneInput): number[] {
  const r = ranges.minmaxReference;
  const n = (x: unknown) => x as number;
  const c5 = (mm(n(i.ppi), r.ppi) + mm(n(i.refreshRate), r.refreshRate)) / 2;
  const c6 = (mm(n(i.cpu), r.cpu) + mm(n(i.gpu), r.gpu)) / 2;
  return [n(i.ram), n(i.storage), n(i.battery), n(i.camera), c5, c6, n(i.price)];
}

export default function Dashboard({ proof }: { proof: ReactNode }) {
  const cnt = useRef(0);
  const timers = useRef<number[]>([]);

  const [view, setView] = useState<ViewKey>("start");
  const [unlockedStep, setUnlockedStep] = useState<FlowStep>(1);
  const [startMenuOpen, setStartMenuOpen] = useState<boolean>(false);
  const [clock, setClock] = useState<string>("--:--");
  const [crtOn, setCrtOn] = useState<boolean>(false);
  const [showBot, setShowBot] = useState<boolean>(true);
  const [deskModal, setDeskModal] = useState<DeskModal>(null);
  const [cpuBars, setCpuBars] = useState<number[]>([28, 42, 34, 52, 30]);

  const [alts, setAlts] = useState<UserAlt[]>([]);
  const [form, setForm] = useState<{ name: string; vals: Vals; srcId: number | null }>({ name: "", vals: blank(), srcId: null });
  const [formErr, setFormErr] = useState<string[]>([]);
  const [brand, setBrand] = useState("");
  const [note, setNote] = useState("");

  const [customPairs, setCustomPairs] = useState<number[]>([...EQUAL]);
  const [activeCell, setActiveCell] = useState<[number, number] | null>(null);
  const [step2Warn, setStep2Warn] = useState<string>("");
  const [ahpLogs, setAhpLogs] = useState<LogEntry[]>([
    { time: "INIT", msg: "Matriks Resiprokal AHP 7×7 siap (CR = 0,000)." },
  ]);

  const [modelChoice, setModelChoice] = useState<"use" | "skip" | null>(null);
  const [modelConfirmed, setModelConfirmed] = useState<boolean>(false);
  const [isPredictingModel, setIsPredictingModel] = useState<boolean>(false);
  const [predictStep, setPredictStep] = useState<number>(0);

  const [selectedClasses, setSelectedClasses] = useState<Segment[]>(["Mid-range", "Flagship"]);
  const [noClassFilter, setNoClassFilter] = useState<boolean>(false);
  const [labelPage, setLabelPage] = useState<number>(0);

  const [isRanking, setIsRanking] = useState<boolean>(false);
  const [rankStep, setRankStep] = useState<number>(0);

  const [finalResult, setFinalResult] = useState<{
    usedModel: boolean;
    activeClasses: Segment[];
    noFilter: boolean;
    rows: RankedRow[];
  } | null>(null);

  const clearTimers = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  };

  useEffect(() => clearTimers, []);

  const isBusy = isPredictingModel || isRanking;

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClock(
        now.toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
      );
    };
    updateClock();
    const id = window.setInterval(updateClock, 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () => {
        setCpuBars((prev) =>
          prev.map(() => (isBusy ? 55 + Math.floor(Math.random() * 44) : 18 + Math.floor(Math.random() * 34))),
        );
      },
      isBusy ? 180 : 900,
    );
    return () => window.clearInterval(id);
  }, [isBusy]);

  const pushLog = (msg: string) => {
    setAhpLogs((prev) => [{ time: timeStamp(), msg }, ...prev].slice(0, 6));
  };

  const datasetPredictions = useMemo(() => {
    return phones
      .filter((p) => p.price !== null)
      .map((p) => {
        const pred = predictSegment(p, modelParams);
        const rec = p as unknown as Record<string, number>;
        return {
          phone: p,
          pred,
          values: ahp.criteria.map((c) => rec[c.field]),
        };
      });
  }, []);

  const datasetStats = useMemo(() => {
    const valid = phones.filter((p) => p.price !== null);
    const avg = (fn: (p: (typeof phones)[number]) => number) =>
      valid.reduce((s, p) => s + fn(p), 0) / Math.max(1, valid.length);
    const segCounts: Record<Segment, number> = { Budget: 0, "Mid-range": 0, Flagship: 0 };
    const brandMap: Record<string, number> = {};
    valid.forEach((p) => {
      segCounts[p.segment] += 1;
      brandMap[p.brand] = (brandMap[p.brand] ?? 0) + 1;
    });
    const topBrands = Object.entries(brandMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    return {
      total: phones.length,
      priced: valid.length,
      brandCount: Object.keys(brandMap).length,
      segCounts,
      topBrands,
      avg: {
        ram: avg((p) => p.ram),
        storage: avg((p) => p.storage),
        battery: avg((p) => p.battery),
        camera: avg((p) => p.camera),
        cpu: avg((p) => p.cpu),
        price: avg((p) => p.price ?? 0),
      },
    };
  }, []);

  const userPredictions = useMemo(() => {
    const map: Record<string, Prediction> = {};
    alts.forEach((a) => {
      map[a.uid] = predictAlt(a);
    });
    return map;
  }, [alts]);

  const labeledTableRows: LabeledEntry[] = useMemo(() => {
    const skip = new Set(alts.map((a) => a.srcId).filter((x): x is number => x !== null));
    const userEntries: LabeledEntry[] = alts.map((a) => {
      const p = userPredictions[a.uid];
      return {
        key: `u_${a.uid}`,
        uid: a.uid,
        name: a.name,
        spec: `${a.input.ram}/${a.input.storage} GB, ${a.input.battery} mAh, $${a.input.price}`,
        predictedClass: p.segment,
        probability: p.probabilities[p.segment],
        ambiguous: p.ambiguous,
        values: userMetricValues(a.input),
      };
    });
    const poolEntries: LabeledEntry[] = datasetPredictions
      .filter((item) => !skip.has(item.phone.id))
      .map((item) => ({
        key: `p_${item.phone.id}`,
        uid: null,
        name: `${item.phone.brand} ${item.phone.ram}/${item.phone.storage}`,
        spec: `${item.phone.battery} mAh, ${item.phone.camera} MP, $${Math.round(item.phone.price as number)}`,
        predictedClass: item.pred.segment,
        probability: item.pred.probabilities[item.pred.segment],
        ambiguous: item.pred.ambiguous,
        values: item.values,
      }));
    return [...userEntries, ...poolEntries];
  }, [alts, userPredictions, datasetPredictions]);

  const classDistribution = useMemo(() => {
    const counts: Record<Segment, number> = { Budget: 0, "Mid-range": 0, Flagship: 0 };
    labeledTableRows.forEach((r) => {
      counts[r.predictedClass] += 1;
    });
    return counts;
  }, [labeledTableRows]);

  const brands = useMemo(() => Array.from(new Set(phones.map((p) => p.brand))).sort(), []);
  const analysis = useMemo(() => analyzeSimple(customPairs), [customPairs]);
  const matrix = useMemo(() => toMatrix(customPairs), [customPairs]);
  const colSums = useMemo(
    () => matrix[0].map((_, j) => matrix.reduce((sum, row) => sum + row[j], 0)),
    [matrix],
  );
  const weights = analysis.weights;
  const crit = ahp.criteria;

  const topPriorities = useMemo(() => {
    return crit
      .map((c, j) => ({ name: c.name, w: weights[j] }))
      .sort((a, b) => b.w - a.w)
      .slice(0, 2);
  }, [crit, weights]);

  const liveMeterSource = useMemo(() => {
    const hasFormInput = ["ram", "storage", "battery", "camera", "cpu", "price"].some(
      (k) => form.vals[k] && Number(form.vals[k]) > 0,
    );
    if (hasFormInput) {
      return {
        label: form.name.trim() || "Preview Form Aktif",
        ram: Number(form.vals.ram) || 0,
        storage: Number(form.vals.storage) || 0,
        battery: Number(form.vals.battery) || 0,
        camera: Number(form.vals.camera) || 0,
        cpu: Number(form.vals.cpu) || 0,
        price: Number(form.vals.price) || 0,
      };
    }
    if (alts.length > 0) {
      const last = alts[alts.length - 1];
      return {
        label: last.name,
        ram: Number(last.input.ram) || 0,
        storage: Number(last.input.storage) || 0,
        battery: Number(last.input.battery) || 0,
        camera: Number(last.input.camera) || 0,
        cpu: Number(last.input.cpu) || 0,
        price: Number(last.input.price) || 0,
      };
    }
    return {
      label: "Rata-rata Dataset (Belum ada input)",
      ram: Math.round(datasetStats.avg.ram),
      storage: Math.round(datasetStats.avg.storage),
      battery: Math.round(datasetStats.avg.battery),
      camera: Math.round(datasetStats.avg.camera),
      cpu: Math.round(datasetStats.avg.cpu),
      price: Math.round(datasetStats.avg.price),
    };
  }, [form, alts, datasetStats]);

  const goView = (next: ViewKey) => {
    setStartMenuOpen(false);
    setView(next);
    scrollTop();
  };

  const invalidateDownstream = (maxKeep: FlowStep) => {
    clearTimers();
    setIsPredictingModel(false);
    setIsRanking(false);
    setFinalResult(null);
    setStep2Warn("");
    if (maxKeep < 3) {
      setModelChoice(null);
      setModelConfirmed(false);
    }
    setUnlockedStep((prev) => (prev > maxKeep ? maxKeep : prev));
  };

  const startTemplate = () => {
    clearTimers();
    const tpl = templateAlts();
    const midRaw = TEMPLATES.find((t) => t.id === "Mid-range")?.pairs ?? EQUAL;
    const prepared = preparePresetPairs(midRaw);
    setAlts(tpl);
    setCustomPairs(prepared);
    setNote("3 kandidat contoh & bobot Saaty Mid-range sudah diisi. Kamu bebas mengubah speknya sebelum klik Next >.");
    setStep2Warn("");
    setModelChoice(null);
    setModelConfirmed(false);
    setIsPredictingModel(false);
    setIsRanking(false);
    setSelectedClasses(["Mid-range", "Flagship"]);
    setNoClassFilter(false);
    setLabelPage(0);
    setFinalResult(null);
    setUnlockedStep(1);
    pushLog("Template Mid-range dimuat (3 kandidat + matriks konsisten).");
    goView(1);
  };

  const startManual = () => {
    clearTimers();
    setAlts([]);
    setForm({ name: "", vals: blank(), srcId: null });
    setFormErr([]);
    setCustomPairs([...EQUAL]);
    setNote("");
    setStep2Warn("");
    setModelChoice(null);
    setModelConfirmed(false);
    setIsPredictingModel(false);
    setIsRanking(false);
    setSelectedClasses(["Mid-range", "Flagship"]);
    setNoClassFilter(false);
    setLabelPage(0);
    setFinalResult(null);
    setUnlockedStep(1);
    pushLog("Sesi manual baru dimulai (matriks reset 1:1).");
    goView(1);
  };

  const tryAdd = (name: string, vals: Vals, srcId: number | null) => {
    const input = toInput(vals);
    const v = validateInput(input);
    if (v.errors.length) return v.errors;
    setAlts((a) => [...a, { uid: `u${++cnt.current}`, name: name.trim() || `Alternatif ${a.length + 1}`, srcId, input }]);
    invalidateDownstream(1);
    return [];
  };

  const removeAlt = (uid: string) => {
    setAlts((l) => l.filter((y) => y.uid !== uid));
    invalidateDownstream(1);
  };

  const pickPhone = (id: number) => {
    const p = phones.find((x) => x.id === id);
    if (!p) return;
    const rec = p as unknown as Record<string, number | null>;
    setForm({
      name: `${p.brand} ${p.ram}/${p.storage}`,
      srcId: p.id,
      vals: Object.fromEntries(FIELDS.map((fl) => [fl.k, rec[fl.k] == null ? "" : String(rec[fl.k])])),
    });
    setFormErr([]);
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    file.text().then((t) => {
      const lines = t.split(/\r?\n/).filter((l) => l.trim());
      const head = lines[0].split(/[,;]/).map((x) => x.trim());
      let ok = 0;
      const bad: string[] = [];
      const next: UserAlt[] = [];
      lines.slice(1).forEach((ln, n) => {
        const c = ln.split(/[,;]/).map((x) => x.trim());
        const vals = blank();
        FIELDS.forEach((fl) => {
          const i = head.indexOf(fl.k);
          if (i >= 0) vals[fl.k] = c[i] ?? "";
        });
        const input = toInput(vals);
        if (validateInput(input).errors.length) bad.push(`baris ${n + 2}`);
        else {
          ok++;
          next.push({ uid: `u${++cnt.current}`, name: c[head.indexOf("nama")] || `Alternatif CSV ${n + 1}`, srcId: null, input });
        }
      });
      const msg = `${ok} alternatif dari CSV ditambahkan.${bad.length ? ` Dilewati karena tidak valid: ${bad.join(", ")}.` : ""}`;
      if (next.length > 0) {
        setAlts((a) => [...a, ...next]);
        invalidateDownstream(1);
      }
      setNote(msg);
    });
  };

  const updatePair = (index: number, value: number) => {
    const next = customPairs.map((x, i) => (i === index ? value : x));
    const [ci, cj] = PAIRS[index];
    const nextCr = computeAhpMetrics(next).cr;
    setCustomPairs(next);
    pushLog(`${crit[ci].code} vs ${crit[cj].code} → ${saatyShort(value)} (CR: ${f(nextCr, 3)})`);
    invalidateDownstream(2);
  };

  const handleApplySuggestion = () => {
    if (analysis.consistent) return;
    const next = customPairs.map((x, i) => (i === analysis.worst.k ? analysis.worst.suggest : x));
    const nextCr = computeAhpMetrics(next).cr;
    setCustomPairs(next);
    pushLog(
      `Saran diterapkan: ${crit[analysis.worst.i].code} vs ${crit[analysis.worst.j].code} → ${saatyShort(analysis.worst.suggest)} (CR: ${f(nextCr, 3)})`,
    );
    invalidateDownstream(2);
  };

  const handleAutoFix = () => {
    if (analysis.consistent) return;
    const fixed = autoFixConsistent(customPairs);
    const nextCr = computeAhpMetrics(fixed).cr;
    setCustomPairs(fixed);
    pushLog(`Perbaikan otomatis selesai → CR turun ke ${f(nextCr, 3)}.`);
    invalidateDownstream(2);
  };

  const handleProceedToStep2 = () => {
    if (alts.length === 0) return;
    setUnlockedStep((s) => (s < 2 ? 2 : s));
    goView(2);
  };

  const handleProceedToStep3 = () => {
    if (!analysis.consistent) {
      setStep2Warn(
        `Tidak dapat lanjut ke Langkah 3 karena CR masih ${f(analysis.cr, 3)} (syarat konsistensi ≤ ${f(CR_LIMIT, 1)}). Perbaiki nilai di matriks atau klik Terapkan saran / Perbaiki otomatis.`,
      );
      return;
    }
    setStep2Warn("");
    setUnlockedStep((s) => (s < 3 ? 3 : s));
    goView(3);
  };

  const handleSelectModelChoice = (choice: "use" | "skip") => {
    clearTimers();
    setIsPredictingModel(false);
    setIsRanking(false);
    setFinalResult(null);
    setUnlockedStep(3);
    if (choice === "use") {
      setModelChoice("use");
      setModelConfirmed(false);
    } else {
      setModelChoice("skip");
      setModelConfirmed(false);
      setNoClassFilter(true);
    }
  };

  const handleConfirmUseModel = () => {
    clearTimers();
    setModelConfirmed(false);
    setIsPredictingModel(true);
    setPredictStep(0);

    timers.current = [
      window.setTimeout(() => setPredictStep(1), 540),
      window.setTimeout(() => setPredictStep(2), 1120),
      window.setTimeout(() => {
        setIsPredictingModel(false);
        setModelConfirmed(true);
        setLabelPage(0);
      }, 1720),
    ];
  };

  const handleCancelUseModel = () => {
    clearTimers();
    setIsPredictingModel(false);
    setModelChoice(null);
    setModelConfirmed(false);
    setFinalResult(null);
    setUnlockedStep(3);
  };

  const toggleClassCheckbox = (seg: Segment) => {
    setFinalResult(null);
    setUnlockedStep(3);
    setNoClassFilter(false);
    setSelectedClasses((prev) => {
      const exists = prev.includes(seg);
      return exists ? prev.filter((s) => s !== seg) : [...prev, seg];
    });
  };

  const handleSelectNoChoice = () => {
    setFinalResult(null);
    setUnlockedStep(3);
    setSelectedClasses([]);
    setNoClassFilter(true);
  };

  const canProceedSketch =
    analysis.consistent &&
    !isPredictingModel &&
    (modelChoice === "skip" ||
      (modelChoice === "use" && modelConfirmed && (noClassFilter || selectedClasses.length > 0)));

  const handleSketchNext = () => {
    if (!canProceedSketch || alts.length === 0) return;

    clearTimers();
    const usedModel = modelChoice === "use";
    const allowedClasses: Segment[] =
      !usedModel || noClassFilter ? [...ALL_SEGS] : [...selectedClasses];

    setIsRanking(true);
    setRankStep(0);
    setUnlockedStep(4);
    goView(4);

    timers.current = [
      window.setTimeout(() => setRankStep(1), 560),
      window.setTimeout(() => {
        const skipIds = new Set(alts.map((a) => a.srcId).filter((x): x is number => x !== null));

        const userItems = alts
          .map((a) => {
            const pred = userPredictions[a.uid];
            return {
              key: `u${a.uid}`,
              uid: a.uid as string | null,
              name: a.name,
              sub: `${a.input.ram}/${a.input.storage}, ${a.input.battery} mAh, $${a.input.price}`,
              predictedClass: usedModel ? pred.segment : null,
              v: userMetricValues(a.input),
              specs: {
                ram: Number(a.input.ram) || 0,
                storage: Number(a.input.storage) || 0,
                battery: Number(a.input.battery) || 0,
                camera: Number(a.input.camera) || 0,
                price: Number(a.input.price) || 0,
              },
            };
          })
          .filter((item) => !usedModel || noClassFilter || (item.predictedClass && allowedClasses.includes(item.predictedClass)));

        const finalUserItems =
          userItems.length > 0
            ? userItems
            : alts.map((a) => ({
                key: `u${a.uid}`,
                uid: a.uid as string | null,
                name: a.name,
                sub: `${a.input.ram}/${a.input.storage}, ${a.input.battery} mAh, $${a.input.price}`,
                predictedClass: usedModel ? userPredictions[a.uid].segment : null,
                v: userMetricValues(a.input),
                specs: {
                  ram: Number(a.input.ram) || 0,
                  storage: Number(a.input.storage) || 0,
                  battery: Number(a.input.battery) || 0,
                  camera: Number(a.input.camera) || 0,
                  price: Number(a.input.price) || 0,
                },
              }));

        const poolItems = datasetPredictions
          .filter((item) => !skipIds.has(item.phone.id))
          .filter((item) => !usedModel || noClassFilter || allowedClasses.includes(item.pred.segment))
          .map((item) => ({
            key: `p${item.phone.id}`,
            uid: null as string | null,
            name: `${item.phone.brand} ${item.phone.ram}/${item.phone.storage}`,
            sub: `${item.phone.battery} mAh, ${item.phone.camera} MP, $${Math.round(item.phone.price as number)}`,
            predictedClass: usedModel ? item.pred.segment : null,
            v: item.values,
            specs: {
              ram: item.phone.ram,
              storage: item.phone.storage,
              battery: item.phone.battery,
              camera: item.phone.camera,
              price: Math.round(item.phone.price as number),
            },
          }));

        const combined = [...poolItems, ...finalUserItems];
        const res = topsis(
          combined.map((r) => r.v),
          normalizeWeights(weights),
          ahp.criteria.map((c) => c.type === "cost"),
        );

        const ranked: RankedRow[] = combined
          .map((r, i) => ({
            key: r.key,
            uid: r.uid,
            name: r.name,
            sub: r.sub,
            predictedClass: r.predictedClass,
            closeness: res.closeness[i],
            rank: 0,
            specs: r.specs,
          }))
          .sort((a, b) => b.closeness - a.closeness)
          .map((r, i) => ({ ...r, rank: i + 1 }));

        setFinalResult({
          usedModel,
          activeClasses: allowedClasses,
          noFilter: !usedModel || noClassFilter,
          rows: ranked,
        });
        setIsRanking(false);
      }, 1150),
    ];
  };

  const totalLabelPages = Math.max(1, Math.ceil(labeledTableRows.length / PAGE_SIZE));
  const pagedLabelRows = labeledTableRows.slice(labelPage * PAGE_SIZE, (labelPage + 1) * PAGE_SIZE);

  const rows = finalResult?.rows ?? [];
  const winner = rows[0] ?? null;
  const bestUserRow = rows.find((r) => r.uid !== null) ?? null;
  const compareTarget =
    winner && bestUserRow && bestUserRow.key !== winner.key ? bestUserRow : (rows[1] ?? null);
  const top = rows.slice(0, 10);
  const mine = rows.filter((r) => r.uid && r.rank > 10);
  const topIds = top.filter((r) => r.key.startsWith("p")).map((r) => Number(r.key.slice(1)));
  const letter = (uid: string | null) => LET[alts.findIndex((a) => a.uid === uid)] ?? "?";
  const singleSelectedSeg: Segment | null =
    finalResult && !finalResult.noFilter && finalResult.activeClasses.length === 1
      ? finalResult.activeClasses[0]
      : null;

  const activeLoaderTitle = isPredictingModel
    ? `RandomForest.exe — ${alts.length + datasetPredictions.length} Data`
    : "TOPSIS_Ranker.exe — Ranking";
  const activeLoaderStep = isPredictingModel
    ? (MODEL_STEPS[predictStep] ?? MODEL_STEPS[0])
    : (RANK_STEPS[rankStep] ?? RANK_STEPS[0]);

  const highlightRow = activeCell ? activeCell[0] : !analysis.consistent ? analysis.worst.i : -1;
  const highlightCol = activeCell ? activeCell[1] : !analysis.consistent ? analysis.worst.j : -1;
  const step3Unlocked = unlockedStep >= 3 && analysis.consistent;
  const step4Unlocked = unlockedStep >= 4 && analysis.consistent && (isRanking || Boolean(finalResult));

  const vuLitCount = Math.min(15, Math.max(1, Math.round((analysis.cr / 0.3) * 15)));

  const botMessage = useMemo(() => {
    if (view === "start") {
      return "Halo! Klik Pakai Template kalau mau tes cepat, atau klik ikon desktop di kiri buat intip dataset 663 HP.";
    }
    if (view === 1) {
      return alts.length === 0
        ? "Tambahkan minimal 1 HP incaran dulu. Coba geser slider—meteran di kiri bawah ikut bergerak real-time!"
        : `Mantap, ${alts.length} kandidat sudah masuk. Kamu bisa tambah HP lagi atau langsung klik Next > ke Matriks Saaty.`;
    }
    if (view === 2) {
      return analysis.consistent
        ? `Bobot sudah konsisten (CR ${f(analysis.cr, 3)} ≤ 0,1). Aman banget buat lanjut ke tahap Prediksi Model!`
        : `Waduh, CR masih ${f(analysis.cr, 3)}. Klik tombol Perbaiki otomatis biar langsung masuk zona hijau VU-Meter.`;
    }
    if (view === 3) {
      if (modelChoice === null) return "Pilih Gunakan Model kalau mau Random Forest nebak kelas dulu, atau Tidak Gunakan Model buat langsung adu semua HP.";
      if (modelChoice === "use" && !modelConfirmed) return "Tinggal klik Konfirmasi & Jalankan Model—siap-siap lihat figuran pixel-nya ngebut!";
      return "Pilih kelas yang mau dibandingkan, lalu klik Next > untuk melihat juara TOPSIS.";
    }
    if (view === 4) {
      return winner
        ? `Juara #1 jatuh ke ${winner.name} (${Math.round(winner.closeness * 100)}/100)! Cek tabel perbandingan cepat di bawahnya.`
        : "Sedang menyusun peringkat akhir TOPSIS...";
    }
    return "Ini halaman pembuktian ilmiah model Random Forest & AHP dari 663 dataset ponsel.";
  }, [view, alts.length, analysis.consistent, analysis.cr, modelChoice, modelConfirmed, winner]);

  const flowNode2State = modelChoice === null ? "active" : modelChoice === "use" && !modelConfirmed ? "active" : "done";
  const flowNode3State =
    modelChoice === null || (modelChoice === "use" && !modelConfirmed)
      ? "idle"
      : canProceedSketch
        ? "done"
        : "active";

  return (
    <div className="w95-desktop" onClick={() => startMenuOpen && setStartMenuOpen(false)}>
      {crtOn && <div className="crt-overlay" aria-hidden="true" />}

      {deskModal && (
        <div className="w95-modal-backdrop" onClick={() => setDeskModal(null)}>
          <div className="w95-modal-win" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="w95-titlebar">
              <div className="w95-title-left">
                <span className="w95-app-icon">
                  {deskModal === "guide" ? <PixelFileIcon size={14} /> : <PixelDbIcon size={14} />}
                </span>
                <span className="w95-title-text">
                  {deskModal === "guide" ? "CARA_PAKAI.TXT — Notepad" : "DATASET_663.DB — Inspector"}
                </span>
              </div>
              <button type="button" className="w95-ctrl-btn" onClick={() => setDeskModal(null)}>
                X
              </button>
            </div>
            <div style={{ padding: 12 }}>
              <div className="w95-notepad">
                {deskModal === "guide" ? (
                  <>
                    <h3 style={{ marginBottom: 8 }}>Panduan Singkat SPK Smartphone</h3>
                    <p><b>1. Alternatif HP:</b> Masukkan minimal 1 HP incaran lewat form slider, ambil contoh dari database 663 HP, atau unggah CSV.</p>
                    <p><b>2. Matriks Saaty 7×7:</b> Tentukan fitur mana yang lebih penting buatmu lewat dropdown segitiga atas. Pastikan rasio konsistensi <b>CR ≤ 0,1</b> (bisa dibantu tombol Perbaiki otomatis).</p>
                    <p><b>3. Prediksi Model:</b> Pilih <b>Gunakan Model</b> agar Random Forest melabeli kelas Budget/Mid-range/Flagship dulu, atau pilih <b>Tidak Gunakan Model</b> untuk langsung memeringkat semuanya.</p>
                    <p style={{ marginBottom: 0 }}><b>4. Hasil TOPSIS:</b> Lihat Juara #1, perbandingan langsung melawan kandidat terbaikmu, peta sebaran harga, dan daftar 10 besar.</p>
                  </>
                ) : (
                  <>
                    <h3 style={{ marginBottom: 8 }}>Ringkasan Database Smartphone (NanoReview)</h3>
                    <div className="confirm-meta" style={{ marginTop: 8 }}>
                      <div>
                        <span>TOTAL PONSEL</span>
                        <b>{datasetStats.total} unit</b>
                      </div>
                      <div>
                        <span>JUMLAH MEREK</span>
                        <b>{datasetStats.brandCount} merek</b>
                      </div>
                      <div>
                        <span>RATA-RATA HARGA</span>
                        <b>${Math.round(datasetStats.avg.price)}</b>
                      </div>
                    </div>
                    <p className="hint" style={{ marginBottom: 6 }}>Sebaran kelas dalam dataset:</p>
                    <div className="dist-legend" style={{ marginBottom: 12 }}>
                      <span><b style={{ color: "var(--budget)" }}>Budget:</b> {datasetStats.segCounts.Budget} HP</span>
                      <span><b style={{ color: "var(--mid)" }}>Mid-range:</b> {datasetStats.segCounts["Mid-range"]} HP</span>
                      <span><b style={{ color: "var(--flag)" }}>Flagship:</b> {datasetStats.segCounts.Flagship} HP</span>
                    </div>
                    <p className="hint" style={{ marginBottom: 6 }}>6 Merek terbanyak:</p>
                    <div className="btn-row">
                      {datasetStats.topBrands.map(([b, c]) => (
                        <span key={b} className="status-tag">{b}: {c}</span>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div className="btn-row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                <button type="button" className="w95-btn w95-btn-primary" onClick={() => setDeskModal(null)}>
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isBusy && (
        <div className="pred-overlay" role="status" aria-live="polite">
          <div className="w95-dialog">
            <div className="w95-titlebar">
              <div className="w95-title-left">
                <span className="w95-app-icon">
                  <PixelChipIcon size={14} />
                </span>
                <span className="w95-title-text">{activeLoaderTitle}</span>
              </div>
            </div>
            <div className="w95-dialog-body">
              <p className="pred-step">{activeLoaderStep.text}</p>

              <PixelRunnerSprite progressPct={activeLoaderStep.pct} />

              <div className="w95-progress-track">
                <div className="w95-progress-blocks" style={{ width: `${activeLoaderStep.pct}%` }} />
              </div>

              <div className="pred-meta-row">
                {isPredictingModel ? (
                  <div className="pred-segs">
                    <span className="pred-dot" style={{ background: "var(--budget)", animationDelay: "0s" }} />
                    <span>Budget</span>
                    <span className="pred-dot" style={{ background: "var(--mid)", animationDelay: "0.2s" }} />
                    <span>Mid</span>
                    <span className="pred-dot" style={{ background: "var(--flag)", animationDelay: "0.4s" }} />
                    <span>Flag</span>
                  </div>
                ) : (
                  <span className="px-font" style={{ fontSize: "0.62rem", color: "var(--muted)" }}>
                    TOPSIS SOLVER
                  </span>
                )}
                <span className="px-font" style={{ fontSize: "0.7rem", color: "var(--win-navy)", fontWeight: 700 }}>
                  {activeLoaderStep.pct}%
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <aside className="w95-icon-rail" aria-label="Pintasan desktop">
        <button type="button" className="w95-desk-icon" onClick={startTemplate}>
          <span className="w95-desk-icon-box">
            <PixelPhoneIcon size={22} />
          </span>
          <span>Template.wiz</span>
        </button>

        <button type="button" className="w95-desk-icon" onClick={() => setDeskModal("dataset")}>
          <span className="w95-desk-icon-box">
            <PixelDbIcon size={22} />
          </span>
          <span>Dataset_663.db</span>
        </button>

        <button type="button" className="w95-desk-icon" onClick={() => setDeskModal("guide")}>
          <span className="w95-desk-icon-box">
            <PixelFileIcon size={22} />
          </span>
          <span>Cara_Pakai.txt</span>
        </button>

        <button type="button" className="w95-desk-icon" onClick={() => goView("proof")}>
          <span className="w95-desk-icon-box">
            <PixelTrophyIcon size={22} />
          </span>
          <span>Evaluasi.log</span>
        </button>
      </aside>

      <div className="w95-window">
        <div className="w95-titlebar">
          <div className="w95-title-left">
            <span className="w95-app-icon">
              <PixelPhoneIcon size={14} />
            </span>
            <span className="w95-title-text">SPK_SMARTPHONE_WIZARD.EXE</span>
          </div>
          <div className="w95-win-controls" aria-hidden="true">
            <button type="button" className="w95-ctrl-btn" tabIndex={-1} onClick={() => goView("start")}>_</button>
            <button type="button" className="w95-ctrl-btn" tabIndex={-1} onClick={() => setDeskModal("dataset")}>□</button>
            <button type="button" className="w95-ctrl-btn" tabIndex={-1} onClick={() => goView("start")}>X</button>
          </div>
        </div>

        <div className="w95-menubar">
          <div className="w95-menu-links">
            <button type="button" className={`w95-menu-btn ${view === "start" ? "active" : ""}`} onClick={() => goView("start")}>
              <u>S</u>tart
            </button>
            <button type="button" className={`w95-menu-btn ${view === 1 ? "active" : ""}`} onClick={() => goView(1)}>
              <u>1</u> Alternatif
            </button>
            <button type="button" className={`w95-menu-btn ${view === 2 ? "active" : ""}`} disabled={unlockedStep < 2} onClick={() => goView(2)}>
              <u>2</u> Matriks Saaty
            </button>
            <button type="button" className={`w95-menu-btn ${view === 3 ? "active" : ""}`} disabled={!step3Unlocked} onClick={() => goView(3)}>
              <u>3</u> Prediksi Model
            </button>
            <button type="button" className={`w95-menu-btn ${view === 4 ? "active" : ""}`} disabled={!step4Unlocked} onClick={() => goView(4)}>
              <u>4</u> Hasil Peringkat
            </button>
          </div>

          <div className="w95-menu-links">
            <button type="button" className="w95-menu-btn" onClick={() => setDeskModal("guide")}>
              Panduan
            </button>
            <button
              type="button"
              className={`w95-menu-btn ${view === "proof" ? "active" : ""}`}
              onClick={() => goView(view === "proof" ? (step4Unlocked ? 4 : unlockedStep) : "proof")}
            >
              {view === "proof" ? "← Kembali ke Wizard" : "Bukti & Evaluasi"}
            </button>
          </div>
        </div>

        <nav className="w95-mobile-steps" aria-label="Navigasi langkah mobile">
          <button type="button" className={`w95-m-step ${view === "start" ? "active" : ""}`} onClick={() => goView("start")}>
            0. START
          </button>
          <button type="button" className={`w95-m-step ${view === 1 ? "active" : ""}`} onClick={() => goView(1)}>
            1. HP ({alts.length})
          </button>
          <button type="button" className={`w95-m-step ${view === 2 ? "active" : ""}`} disabled={unlockedStep < 2} onClick={() => goView(2)}>
            2. SAATY
          </button>
          <button type="button" className={`w95-m-step ${view === 3 ? "active" : ""}`} disabled={!step3Unlocked} onClick={() => goView(3)}>
            3. AI
          </button>
          <button type="button" className={`w95-m-step ${view === 4 ? "active" : ""}`} disabled={!step4Unlocked} onClick={() => goView(4)}>
            4. HASIL
          </button>
          <button type="button" className={`w95-m-step ${view === "proof" ? "active" : ""}`} onClick={() => goView("proof")}>
            BUKTI
          </button>
        </nav>

        <div className="w95-workspace">
          <aside className="w95-wiz-side" aria-label="Tahapan Setup Wizard">
            <div>
              <span className="w95-wiz-badge">
                <PixelPhoneIcon size={12} />
                PIXEL WIZARD
              </span>
              <h1>SPK SMARTPHONE</h1>
              <p className="w95-wiz-desc">
                Asisten komparasi HP: tebak kelas segmen dengan AI lalu urutkan kandidat terbaik sesuai prioritasmu.
              </p>

              <div className="w95-step-list">
                <button
                  type="button"
                  className={`w95-step-btn ${view === "start" ? "active" : ""}`}
                  onClick={() => goView("start")}
                >
                  <span><span className="w95-step-num">0</span> Selamat Datang</span>
                </button>

                <button
                  type="button"
                  className={`w95-step-btn ${view === 1 ? "active" : ""}`}
                  onClick={() => goView(1)}
                >
                  <span><span className="w95-step-num">1</span> Alternatif HP</span>
                  <span className="w95-step-tag">{alts.length}</span>
                </button>

                <button
                  type="button"
                  className={`w95-step-btn ${view === 2 ? "active" : ""}`}
                  disabled={unlockedStep < 2}
                  onClick={() => goView(2)}
                >
                  <span><span className="w95-step-num">2</span> Bobot Saaty</span>
                  <span className="w95-step-tag">{unlockedStep < 2 ? "LOCK" : analysis.consistent ? "OK" : "CR!"}</span>
                </button>

                <button
                  type="button"
                  className={`w95-step-btn ${view === 3 ? "active" : ""}`}
                  disabled={!step3Unlocked}
                  onClick={() => goView(3)}
                >
                  <span><span className="w95-step-num">3</span> Prediksi &amp; Kelas</span>
                  <span className="w95-step-tag">{!step3Unlocked ? "LOCK" : modelChoice === "use" ? "RF" : modelChoice === "skip" ? "SKIP" : "?"}</span>
                </button>

                <button
                  type="button"
                  className={`w95-step-btn ${view === 4 ? "active" : ""}`}
                  disabled={!step4Unlocked}
                  onClick={() => goView(4)}
                >
                  <span><span className="w95-step-num">4</span> Hasil TOPSIS</span>
                  <span className="w95-step-tag">{!step4Unlocked ? "LOCK" : rows.length}</span>
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {showBot && (
                <div className="clippy-card" role="note" aria-label="Asisten Pixel">
                  <div className="clippy-head">
                    <div className="clippy-head-left">
                      <PixelBotIcon size={20} />
                      <span className="clippy-name">CHIPPY 8-BIT</span>
                    </div>
                    <button
                      type="button"
                      className="clippy-close"
                      title="Sembunyikan Asisten"
                      onClick={() => setShowBot(false)}
                    >
                      X
                    </button>
                  </div>
                  <p className="clippy-text">{botMessage}</p>
                </div>
              )}

              <div className="w95-side-box">
                <div className="w95-side-row">
                  <span>Kandidat:</span>
                  <b>{alts.length} HP</b>
                </div>
                <div className="w95-side-row">
                  <span>Rasio CR:</span>
                  <b><AnimNum value={analysis.cr} decimals={3} /></b>
                </div>
                <div className="w95-side-row">
                  <span>Mode AI:</span>
                  <b>{modelChoice === "use" ? "Random Forest" : modelChoice === "skip" ? "Tanpa Model" : "-"}</b>
                </div>
              </div>
            </div>
          </aside>

          <main className="w95-main-pane">
            {showBot && (
              <div className="mobile-clippy-wrap">
                <div className="clippy-card">
                  <div className="clippy-head">
                    <div className="clippy-head-left">
                      <PixelBotIcon size={18} />
                      <span className="clippy-name">CHIPPY 8-BIT</span>
                    </div>
                    <button type="button" className="clippy-close" onClick={() => setShowBot(false)}>
                      X
                    </button>
                  </div>
                  <p className="clippy-text">{botMessage}</p>
                </div>
              </div>
            )}

            <div className="w95-step-stage" key={String(view)}>
              {view === "start" && (
                <section className="w95-sunken-panel">
                  <div className="panel-head">
                    <div>
                      <div className="panel-head-title">
                        <PixelPhoneIcon size={22} />
                        <h2>Selamat Datang di SPK Pemilihan Smartphone</h2>
                      </div>
                      <p>Harga HP kelas Budget, Mid-range, dan Flagship sering saling tumpang tindih. Wizard ini menuntun kamu membandingkan spek secara adil dalam 4 langkah singkat.</p>
                    </div>
                    <span className="status-tag">663 DATASET HP</span>
                  </div>

                  <div className="ticker-wrap" aria-label="Statistik sistem berjalan">
                    <div className="ticker-track">
                      <div className="ticker-chunk">
                        <span>663 SMARTPHONE DATABASE</span>
                        <span className="ticker-sep">★</span>
                        <span>21 MEREK GLOBAL</span>
                        <span className="ticker-sep">★</span>
                        <span>150 POHON RANDOM FOREST</span>
                        <span className="ticker-sep">★</span>
                        <span>MATRIKS AHP SAATY 7×7</span>
                        <span className="ticker-sep">★</span>
                        <span>PERINGKAT TOPSIS REAL-TIME</span>
                        <span className="ticker-sep">★</span>
                      </div>
                      <div className="ticker-chunk" aria-hidden="true">
                        <span>663 SMARTPHONE DATABASE</span>
                        <span className="ticker-sep">★</span>
                        <span>21 MEREK GLOBAL</span>
                        <span className="ticker-sep">★</span>
                        <span>150 POHON RANDOM FOREST</span>
                        <span className="ticker-sep">★</span>
                        <span>MATRIKS AHP SAATY 7×7</span>
                        <span className="ticker-sep">★</span>
                        <span>PERINGKAT TOPSIS REAL-TIME</span>
                        <span className="ticker-sep">★</span>
                      </div>
                    </div>
                  </div>

                  <div className="hero-grid">
                    <div>
                      <div className="w95-banner" style={{ marginBottom: 12 }}>
                        <span className="w95-banner-icon">i</span>
                        <div>
                          <b>Cara kerja singkat:</b> Masukkan HP incaranmu → atur bobot fitur penting → pilih mau tebak kelas pakai Random Forest atau langsung → lihat pemenangnya.
                        </div>
                      </div>

                      <h3 style={{ fontSize: "1rem", marginBottom: 6 }}>Pilih Cara Memulai</h3>
                      <p className="hint">Coba langsung pakai template contoh atau isi sendiri spesifikasi HP incaranmu dari nol.</p>

                      <div className="start-cards">
                        <button type="button" className="start-opt featured" disabled={isBusy} onClick={startTemplate}>
                          <b>PAKAI TEMPLATE &gt;</b>
                          <small>Otomatis mengisi 3 kandidat HP dan bobot standar. Mulai dari Langkah 1 dan bebas diedit.</small>
                        </button>

                        <button type="button" className="start-opt" disabled={isBusy} onClick={startManual}>
                          <b>ISI SENDIRI &gt;</b>
                          <small>Daftar kandidat kosong dan bobot mulai 1:1. Cocok kalau sudah punya daftar spek sendiri.</small>
                        </button>
                      </div>

                      <div className="myth-box">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <b className="px-font" style={{ fontSize: "0.64rem", color: "var(--win-navy)" }}>
                            CEK CEPAT: KENAPA HARGA SAJA NGGAK CUKUP?
                          </b>
                          <span className="mono" style={{ fontSize: "0.72rem", color: "var(--muted)" }}>Rentang tumpang tindih</span>
                        </div>
                        <div className="myth-bars">
                          <div className="myth-row">
                            <b>Budget</b>
                            <div className="myth-track">
                              <div className="myth-range" style={{ left: "3%", width: "26%", background: "var(--budget)" }} />
                            </div>
                            <span className="mono">$80 – $400</span>
                          </div>
                          <div className="myth-row">
                            <b>Mid-range</b>
                            <div className="myth-track">
                              <div className="myth-range" style={{ left: "14%", width: "44%", background: "var(--mid)" }} />
                            </div>
                            <span className="mono">$220 – $850</span>
                          </div>
                          <div className="myth-row">
                            <b>Flagship</b>
                            <div className="myth-track">
                              <div className="myth-range" style={{ left: "34%", width: "66%", background: "var(--flag)" }} />
                            </div>
                            <span className="mono">$520 – $2.199</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                      <span className="w95-groupbox-title">3 SEGMEN KELAS HP</span>
                      <div className="seg-list">
                        <div className="seg-item">
                          <div className="seg-item-top">
                            <span className="chipseg" style={{ background: "var(--budget)" }}>Budget</span>
                            <span className="mono" style={{ fontSize: "0.75rem", fontWeight: 700 }}>{datasetStats.segCounts.Budget} HP</span>
                          </div>
                          <p>Fokus baterai awet dan harga paling ramah kantong untuk pemakaian harian.</p>
                        </div>

                        <div className="seg-item">
                          <div className="seg-item-top">
                            <span className="chipseg" style={{ background: "var(--mid)" }}>Mid-range</span>
                            <span className="mono" style={{ fontSize: "0.75rem", fontWeight: 700 }}>{datasetStats.segCounts["Mid-range"]} HP</span>
                          </div>
                          <p>Titik seimbang: layar 120Hz halus, kamera tajam, dan performa gaming menengah.</p>
                        </div>

                        <div className="seg-item">
                          <div className="seg-item-top">
                            <span className="chipseg" style={{ background: "var(--flag)" }}>Flagship</span>
                            <span className="mono" style={{ fontSize: "0.75rem", fontWeight: 700 }}>{datasetStats.segCounts.Flagship} HP</span>
                          </div>
                          <p>Spesifikasi tertinggi: prosesor kencang, layar paling tajam, dan kamera kelas atas.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {view === 1 && (
                <section className="w95-sunken-panel">
                  <div className="panel-head">
                    <div>
                      <div className="panel-head-title">
                        <PixelPhoneIcon size={20} />
                        <h2>Langkah 1 dari 4 · Masukkan Kandidat Ponsel</h2>
                      </div>
                      <p>Tambahkan minimal satu ponsel yang ingin dibandingkan. Tidak hafal skor CPU/GPU? Ambil ponsel mirip dari database lalu ubah angkanya.</p>
                    </div>
                    <span className="status-tag">{alts.length} KANDIDAT</span>
                  </div>

                  <div className="split-2">
                    <div>
                      <div className="w95-groupbox">
                        <span className="w95-groupbox-title">DAFTAR KANDIDAT ({alts.length})</span>
                        {alts.length === 0 ? (
                          <p className="hint" style={{ marginBottom: 0 }}>Belum ada ponsel di daftar. Isi formulir di kanan, pilih dari database, atau unggah CSV.</p>
                        ) : (
                          <ul className="alt-list">
                            {alts.map((a, i) => (
                              <li className="alt-item" key={a.uid}>
                                <span className="badge">{LET[i]}</span>
                                <div className="alt-info">
                                  <b>{a.name}</b>
                                  <small>{a.input.ram}/{a.input.storage} GB · {a.input.battery} mAh · {a.input.camera} MP · ${a.input.price}</small>
                                </div>
                                <button type="button" className="w95-btn w95-btn-sm" aria-label={`Hapus ${a.name}`} onClick={() => removeAlt(a.uid)}>
                                  Hapus
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="w95-groupbox">
                        <span className="w95-groupbox-title">METERAN SPEK REAL-TIME VS RATA-RATA</span>
                        <p className="hint" style={{ marginBottom: 8 }}>
                          Memantau: <b>{liveMeterSource.label}</b> (garis merah = rata-rata 663 HP)
                        </p>
                        <div className="meter-box">
                          {[
                            { l: "RAM", val: liveMeterSource.ram, avg: datasetStats.avg.ram, max: 16, unit: "GB" },
                            { l: "Storage", val: liveMeterSource.storage, avg: datasetStats.avg.storage, max: 512, unit: "GB" },
                            { l: "Baterai", val: liveMeterSource.battery, avg: datasetStats.avg.battery, max: 7000, unit: "mAh" },
                            { l: "Kamera", val: liveMeterSource.camera, avg: datasetStats.avg.camera, max: 200, unit: "MP" },
                            { l: "CPU", val: liveMeterSource.cpu, avg: datasetStats.avg.cpu, max: 538809, unit: "" },
                            { l: "Harga", val: liveMeterSource.price, avg: datasetStats.avg.price, max: 2199, unit: "$" },
                          ].map((m) => (
                            <div className="meter-row" key={m.l}>
                              <b>{m.l}</b>
                              <div className="meter-track">
                                <div className="meter-fill" style={{ width: `${Math.min(100, (m.val / m.max) * 100)}%` }} />
                                <span className="meter-avg-pin" style={{ left: `${Math.min(98, (m.avg / m.max) * 100)}%` }} title={`Rata-rata: ${Math.round(m.avg)}`} />
                              </div>
                              <span className="mono" style={{ textAlign: "right" }}>
                                {m.unit === "$" ? `$${m.val}` : m.val > 9999 ? `${Math.round(m.val / 1000)}k` : `${m.val}${m.unit ? " " + m.unit : ""}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="w95-groupbox">
                        <span className="w95-groupbox-title">AMBIL DARI DATABASE (663 HP)</span>
                        <div className="pick-row">
                          <select className="w95-select" aria-label="Merek" value={brand} onChange={(e) => setBrand(e.target.value)}>
                            <option value="">Pilih merek</option>
                            {brands.map((b) => <option key={b}>{b}</option>)}
                          </select>
                          <select className="w95-select" aria-label="Model" disabled={!brand} value="" onChange={(e) => pickPhone(Number(e.target.value))}>
                            <option value="">Pilih model</option>
                            {phones.filter((p) => p.brand === brand && p.price !== null).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.ram}/{p.storage} GB, {p.battery} mAh, ${Math.round(p.price as number)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                        <span className="w95-groupbox-title">IMPOR MASSAL VIA CSV</span>
                        <p className="hint">Unduh template CSV, isi di Excel/Sheets tanpa mengubah nama kolom, lalu unggah lagi.</p>
                        <div className="btn-row">
                          <button type="button" className="w95-btn w95-btn-sm" onClick={downloadTemplate}>Unduh Template CSV</button>
                          <label className="filebtn">
                            Unggah CSV
                            <input type="file" accept=".csv,text/csv" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
                          </label>
                        </div>
                        {note && <p className="hint" style={{ marginTop: 8, marginBottom: 0 }} role="status">{note}</p>}
                      </div>
                    </div>

                    <div>
                      <div style={{ marginBottom: 10 }}>
                        <label htmlFor="nm" style={{ display: "block", fontSize: "0.84rem", fontWeight: 700, marginBottom: 4 }}>
                          Nama Kandidat Ponsel
                        </label>
                        <input
                          id="nm"
                          type="text"
                          className="w95-input text"
                          placeholder="Misal: Ponsel Incaran A"
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                      </div>

                      {SPEC_GROUPS.map((grp) => (
                        <div className="w95-groupbox" key={grp.id}>
                          <span className="w95-groupbox-title">{grp.code}</span>
                          {FIELDS.filter((fl) => fl.group === grp.id).map((fl) => {
                            const tag = friendlyTag(fl.k, form.vals[fl.k]);
                            return (
                              <div className="fld" key={fl.k}>
                                <label htmlFor={`n_${fl.k}`}>
                                  {fl.l}
                                  {tag && <span className="fld-tag" key={tag}>{tag}</span>}
                                  <small>{fl.u}{fl.req ? "" : " (opsional)"}</small>
                                </label>
                                <input
                                  type="range"
                                  aria-label={fl.l}
                                  min={fl.min}
                                  max={fl.max}
                                  step={fl.step}
                                  value={Number(form.vals[fl.k]) || fl.min}
                                  onChange={(e) => setForm({ ...form, vals: { ...form.vals, [fl.k]: e.target.value } })}
                                />
                                <input
                                  id={`n_${fl.k}`}
                                  type="number"
                                  step="any"
                                  className="w95-input"
                                  value={form.vals[fl.k]}
                                  onChange={(e) => setForm({ ...form, vals: { ...form.vals, [fl.k]: e.target.value } })}
                                />
                              </div>
                            );
                          })}
                        </div>
                      ))}

                      {formErr.map((e) => <p className="warn" key={e}>{e}</p>)}

                      <div className="btn-row">
                        <button
                          type="button"
                          className="w95-btn w95-btn-primary"
                          onClick={() => {
                            const e = tryAdd(form.name, form.vals, form.srcId);
                            setFormErr(e);
                            if (!e.length) setForm({ name: "", vals: blank(), srcId: null });
                          }}
                        >
                          + Tambah ke Daftar
                        </button>
                        <button
                          type="button"
                          className="w95-btn"
                          onClick={() => {
                            setForm({ name: "", vals: blank(), srcId: null });
                            setFormErr([]);
                          }}
                        >
                          Kosongkan Form
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="w95-wiz-footer">
                    <button type="button" className="w95-btn" onClick={() => goView("start")}>
                      &lt; Back
                    </button>
                    <button
                      type="button"
                      className="w95-btn w95-btn-primary"
                      disabled={alts.length === 0}
                      onClick={handleProceedToStep2}
                    >
                      {alts.length === 0 ? "Tambahkan minimal 1 HP" : "Next: Bobot Saaty >"}
                    </button>
                  </div>
                </section>
              )}

              {view === 2 && (
                <section className="w95-sunken-panel">
                  <div className="panel-head">
                    <div>
                      <div className="panel-head-title">
                        <PixelChipIcon size={20} />
                        <h2>Langkah 2 dari 4 · Bobot Kriteria (Matriks Saaty)</h2>
                      </div>
                      <p>Pilih seberapa penting satu kriteria dibanding kriteria lainnya lewat dropdown segitiga atas. Nilai kebalikan di segitiga bawah dan persentase bobot akan terhitung otomatis.</p>
                    </div>
                    <span className="status-tag">
                      CR = <AnimNum value={analysis.cr} decimals={3} />
                    </span>
                  </div>

                  <div className="ahp-legend" aria-label="Legenda skala Saaty">
                    {SAATY_LEGEND.map((item) => (
                      <span className="ahp-legend-item" key={item.n}>
                        <b>{item.n}</b>
                        <span>{item.label}</span>
                      </span>
                    ))}
                  </div>

                  <div className="ahp-topbar">
                    <h3 className="ahp-title">MATRIKS RESIPROKAL AHP {crit.length}×{crit.length}</h3>
                    <div className="btn-row">
                      {TEMPLATES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="w95-btn w95-btn-sm"
                          onClick={() => {
                            const prepared = preparePresetPairs(t.pairs);
                            setCustomPairs(prepared);
                            pushLog(`Preset ${t.id} dimuat (CR: ${f(computeAhpMetrics(prepared).cr, 3)}).`);
                            invalidateDownstream(2);
                          }}
                        >
                          Preset {t.id}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="w95-btn w95-btn-sm"
                        onClick={() => {
                          setCustomPairs([...EQUAL]);
                          pushLog("Matriks direset ke standar 1:1 (CR: 0,000).");
                          invalidateDownstream(2);
                        }}
                      >
                        ↺ Reset 1:1
                      </button>
                    </div>
                  </div>

                  <p className="ahp-scroll-hint">← GESER TABEL KE SAMPING UNTUK MELIHAT C1–C7 →</p>

                  <div className="ahp-matrix-wrap" onMouseLeave={() => setActiveCell(null)}>
                    <table className="ahp-matrix">
                      <thead>
                        <tr>
                          <th>Kriteria</th>
                          {crit.map((c, j) => (
                            <th key={c.code} className={highlightCol === j ? "ahp-hl-head" : ""}>
                              {c.code}
                            </th>
                          ))}
                          <th className="ahp-sum-head">Σ<br />Kolom</th>
                        </tr>
                      </thead>
                      <tbody>
                        {crit.map((rowCrit, i) => (
                          <tr key={rowCrit.code}>
                            <td className={`ahp-crit-cell ${highlightRow === i ? "ahp-cell-hl" : ""}`}>
                              <span className="ahp-crit-code">{rowCrit.code}</span>
                              <span>{rowCrit.name}</span>
                            </td>

                            {crit.map((colCrit, j) => {
                              if (i === j) {
                                return (
                                  <td key={colCrit.code} className="ahp-cell-diag">
                                    1
                                  </td>
                                );
                              }

                              const isHighlighted = highlightRow === i || highlightCol === j;
                              const isMirrorCell = Boolean(activeCell && activeCell[0] === j && activeCell[1] === i);

                              if (i < j) {
                                const k = PAIR_INDEX.get(`${i}-${j}`) as number;
                                const val = customPairs[k];
                                const isWorst = !analysis.consistent && analysis.worst.k === k;
                                return (
                                  <td
                                    key={colCrit.code}
                                    className={isHighlighted ? "ahp-cell-hl" : ""}
                                    onMouseEnter={() => setActiveCell([i, j])}
                                  >
                                    <select
                                      className={`ahp-select ${isWorst ? "worst" : ""}`}
                                      aria-label={`${rowCrit.code} ${rowCrit.name} dibandingkan ${colCrit.code} ${colCrit.name}`}
                                      title={saatyLabel(val, rowCrit.name, colCrit.name)}
                                      value={saatyIndex(val)}
                                      onFocus={() => setActiveCell([i, j])}
                                      onBlur={() => setActiveCell(null)}
                                      onChange={(e) => updatePair(k, SAATY_SIMPLE[Number(e.target.value)])}
                                    >
                                      {SAATY_SIMPLE.map((s, x) => (
                                        <option key={x} value={x}>
                                          {saatyShort(s)}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                );
                              }

                              return (
                                <td
                                  key={colCrit.code}
                                  className={`ahp-cell-recip ${isMirrorCell ? "ahp-cell-mirror" : isHighlighted ? "ahp-cell-hl" : ""}`}
                                  title={`${rowCrit.name} vs ${colCrit.name} = ${formatRecip(matrix[i][j])}`}
                                >
                                  {formatRecip(matrix[i][j])}
                                </td>
                              );
                            })}

                            <td className="ahp-cell-sum">{colSums[i].toFixed(3)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="w95-banner" style={{ marginTop: 10, marginBottom: 14 }}>
                    <span className="w95-banner-icon">?</span>
                    <div>
                      {activeCell ? (
                        <>
                          <b>{crit[activeCell[0]].code} vs {crit[activeCell[1]].code}:</b>{" "}
                          {saatyLabel(
                            customPairs[PAIR_INDEX.get(`${activeCell[0]}-${activeCell[1]}`) as number],
                            crit[activeCell[0]].name,
                            crit[activeCell[1]].name,
                          )}{" "}
                          <span className="mono" style={{ fontSize: "0.78rem" }}>
                            (sel kebalikan {crit[activeCell[1]].code}→{crit[activeCell[0]].code} tersorot kuning)
                          </span>
                        </>
                      ) : (
                        <>Sentuh atau arahkan kursor ke salah satu dropdown di segitiga atas untuk melihat artinya serta sel kebalikan yang menyala otomatis di bawahnya.</>
                      )}
                    </div>
                  </div>

                  <div className="split-even">
                    <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                      <span className="w95-groupbox-title">BOBOT PRIORITAS HASIL</span>
                      {crit.map((c, j) => (
                        <div className="wb" key={c.code}>
                          <span>
                            <b className="mono" style={{ color: "var(--win-navy)" }}>{c.code}</b> {c.name}{c.type === "cost" ? " (cost)" : ""}
                          </span>
                          <span className="wt"><i style={{ width: `${Math.min(100, (weights[j] / 0.6) * 100)}%` }} /></span>
                          <b><AnimNum value={weights[j] * 100} decimals={0} suffix="%" /></b>
                        </div>
                      ))}

                      <div className="sys-log" aria-label="Log aktivitas matriks AHP">
                        {ahpLogs.map((log, idx) => (
                          <div className="sys-log-line" key={`${log.time}-${idx}`}>
                            [{log.time}] {log.msg}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                      <span className="w95-groupbox-title">UJI KONSISTENSI &amp; VU-METER CR</span>
                      <div className={analysis.consistent ? "cons ok" : "cons bad"} role="status">
                        <b>
                          {analysis.consistent ? "Aman & Konsisten" : "Belum Konsisten (Saling Bertabrakan)"}: CR ={" "}
                          <AnimNum value={analysis.cr} decimals={3} />
                        </b>
                        <span className="mono" style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                          λmax <AnimNum value={analysis.lambdaMax} decimals={3} /> · CI <AnimNum value={analysis.ci} decimals={3} /> · RI 1,32 · Syarat CR ≤ {f(CR_LIMIT, 1)}
                        </span>
                        {!analysis.consistent && (
                          <>
                            <span>
                              Pasangan paling bertentangan: <b>{crit[analysis.worst.i].code} ({crit[analysis.worst.i].name})</b> vs{" "}
                              <b>{crit[analysis.worst.j].code} ({crit[analysis.worst.j].name})</b> (saat ini{" "}
                              <b className="mono">{saatyShort(customPairs[analysis.worst.k])}</b> → saran{" "}
                              <b className="mono">{saatyShort(analysis.worst.suggest)}</b>).
                            </span>
                            <div className="btn-row" style={{ marginTop: 4 }}>
                              <button type="button" className="w95-btn w95-btn-sm" onClick={handleApplySuggestion}>
                                Terapkan saran ({saatyShort(analysis.worst.suggest)})
                              </button>
                              <button type="button" className="w95-btn w95-btn-sm w95-btn-navy" onClick={handleAutoFix}>
                                Perbaiki otomatis (CR ≤ 0,1)
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      <div className="vu-wrap" aria-label="VU-Meter konsistensi CR">
                        <div className="vu-head">
                          <span>VU-METER KONSISTENSI</span>
                          <span style={{ color: analysis.consistent ? "#4ade80" : "#f87171" }}>
                            {analysis.consistent ? "SAFE ZONE (≤0.10)" : "OVERLOAD (>0.10)"}
                          </span>
                        </div>
                        <div className="vu-leds">
                          {Array.from({ length: 15 }).map((_, i) => {
                            const lit = i < vuLitCount;
                            const cls = !lit ? "" : i < 5 ? "lit-g" : i < 9 ? "lit-y" : "lit-r";
                            return <span key={i} className={`vu-led ${cls}`} />;
                          })}
                        </div>
                      </div>

                      {!analysis.consistent && (
                        <div className="gate-warn" role="alert">
                          <PixelWarnIcon size={18} />
                          <div>
                            <b>Peringatan:</b> Tidak dapat lanjut ke <b>Langkah 3 (Prediksi Model)</b> sebelum matriks konsisten (<b>CR ≤ 0,1</b>). Saat ini CR = <b className="mono">{f(analysis.cr, 3)}</b>.
                          </div>
                        </div>
                      )}

                      {step2Warn && !analysis.consistent && (
                        <p className="warn" style={{ marginTop: 8 }}>{step2Warn}</p>
                      )}
                    </div>
                  </div>

                  <div className="w95-wiz-footer">
                    <button type="button" className="w95-btn" onClick={() => goView(1)}>
                      &lt; Back
                    </button>
                    <button
                      type="button"
                      className="w95-btn w95-btn-primary"
                      disabled={!analysis.consistent}
                      onClick={handleProceedToStep3}
                    >
                      {analysis.consistent
                        ? "Next: Prediksi Model >"
                        : `Terkunci (CR = ${f(analysis.cr, 3)} > 0,1)`}
                    </button>
                  </div>
                </section>
              )}

              {view === 3 && (
                <section className="w95-sunken-panel">
                  <div className="panel-head">
                    <div>
                      <div className="panel-head-title">
                        <PixelChipIcon size={20} />
                        <h2>Langkah 3 dari 4 · Prediksi Model &amp; Pemilihan Kelas</h2>
                      </div>
                      <p>Tentukan apakah ingin mengelompokkan ponsel ke kelas Budget, Mid-range, dan Flagship memakai Random Forest dulu, atau langsung memeringkat semua data tanpa filter kelas.</p>
                    </div>
                    <span className="status-tag">RF · 150 TREES</span>
                  </div>

                  <div className="flow-diagram" aria-label="Diagram alur pemrosesan interaktif">
                    <div className="flow-node done">
                      <span>NODE 01</span>
                      <b>{alts.length} Kandidat + Saaty</b>
                    </div>
                    <div className="flow-arrow lit">→</div>
                    <div className={`flow-node ${flowNode2State}`}>
                      <span>NODE 02</span>
                      <b>{modelChoice === "use" ? "Random Forest" : modelChoice === "skip" ? "Lewati Model" : "Pilih Jalur"}</b>
                    </div>
                    <div className={`flow-arrow ${flowNode2State === "done" ? "lit" : ""}`}>→</div>
                    <div className={`flow-node ${flowNode3State}`}>
                      <span>NODE 03</span>
                      <b>
                        {modelChoice === "skip" || noClassFilter
                          ? "Semua Kelas"
                          : modelChoice === "use" && modelConfirmed
                            ? `${selectedClasses.length} Kelas Dipilih`
                            : "Filter Kelas"}
                      </b>
                    </div>
                    <div className={`flow-arrow ${canProceedSketch ? "lit" : ""}`}>→</div>
                    <div className={`flow-node ${canProceedSketch ? "active" : ""}`}>
                      <span>NODE 04</span>
                      <b>Peringkat TOPSIS</b>
                    </div>
                  </div>

                  <div className="mode-grid">
                    <button
                      type="button"
                      className={`mode-card ${modelChoice === "use" ? "active" : ""}`}
                      aria-pressed={modelChoice === "use"}
                      disabled={isBusy}
                      onClick={() => handleSelectModelChoice("use")}
                    >
                      <b>GUNAKAN MODEL</b>
                      <small>Kelompokkan seluruh kandidat ke kelas Budget, Mid-range, dan Flagship dengan Random Forest, lalu pilih kelas yang ingin diadu.</small>
                    </button>
                    <button
                      type="button"
                      className={`mode-card ${modelChoice === "skip" ? "active" : ""}`}
                      aria-pressed={modelChoice === "skip"}
                      disabled={isBusy}
                      onClick={() => handleSelectModelChoice("skip")}
                    >
                      <b>TIDAK GUNAKAN MODEL</b>
                      <small>Lewati tahap prediksi kelas dan langsung bandingkan kandidatmu terhadap seluruh data ponsel.</small>
                    </button>
                  </div>

                  {modelChoice === null && (
                    <div className="w95-banner" style={{ marginTop: 14, marginBottom: 0 }}>
                      <span className="w95-banner-icon">i</span>
                      <div>
                        Pilih <b>Gunakan Model</b> untuk membuka dialog konfirmasi pelabelan Random Forest, atau <b>Tidak Gunakan Model</b> untuk langsung melewati pelabelan.
                      </div>
                    </div>
                  )}

                  {modelChoice === "use" && !modelConfirmed && !isPredictingModel && (
                    <div className="confirm-box" role="region" aria-label="Konfirmasi penggunaan model">
                      <h3 style={{ marginBottom: 4, fontSize: "1rem" }}>Konfirmasi Penggunaan Model Klasifikasi</h3>
                      <p className="hint" style={{ marginBottom: 0 }}>
                        Sistem akan menjalankan <b>Random Forest</b> untuk melabeli kelas segmen sebelum kamu memilih kelas alternatif.
                      </p>
                      <div className="confirm-meta">
                        <div>
                          <span>ARSITEKTUR</span>
                          <b>Random Forest (150 pohon)</b>
                        </div>
                        <div>
                          <span>DATA DILABELI</span>
                          <b>{alts.length} kandidat + {datasetPredictions.length} database</b>
                        </div>
                        <div>
                          <span>BOBOT SAATY</span>
                          <b>Konsisten (CR = {f(analysis.cr, 3)})</b>
                        </div>
                      </div>
                      <div className="btn-row">
                        <button type="button" className="w95-btn w95-btn-navy" disabled={isBusy} onClick={handleConfirmUseModel}>
                          Konfirmasi &amp; Jalankan Model
                        </button>
                        <button type="button" className="w95-btn" disabled={isBusy} onClick={handleCancelUseModel}>
                          Batal
                        </button>
                      </div>
                    </div>
                  )}

                  {modelChoice === "use" && isPredictingModel && (
                    <div className="label-box" aria-hidden="true">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <span className="sk-block" style={{ width: 150, height: 18 }} />
                        <span className="sk-block" style={{ width: 190, height: 14 }} />
                      </div>

                      <div className="scroll" style={{ marginTop: 10 }}>
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>No</th>
                              <th>Alternatif / Ponsel</th>
                              <th>Spesifikasi</th>
                              <th>Kelas</th>
                            </tr>
                          </thead>
                          <tbody>
                            {Array.from({ length: 6 }).map((_, idx) => (
                              <tr key={idx}>
                                <td><span className="sk-block" style={{ width: 20, height: 14 }} /></td>
                                <td>
                                  {idx < alts.length && (
                                    <span className="sk-block" style={{ width: 22, height: 20, marginRight: 8, verticalAlign: "middle" }} />
                                  )}
                                  <span className="sk-block" style={{ width: idx % 2 === 0 ? 155 : 185, height: 15, verticalAlign: "middle" }} />
                                </td>
                                <td><span className="sk-block" style={{ width: idx % 2 === 0 ? 200 : 170, height: 14 }} /></td>
                                <td><span className="sk-pill" /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="btn-row" style={{ marginTop: 12 }}>
                        <span className="sk-btn" style={{ width: 108, height: 28 }} />
                        <span className="sk-block" style={{ width: 90, height: 14 }} />
                        <span className="sk-btn" style={{ width: 108, height: 28 }} />
                      </div>

                      <div style={{ marginTop: 16 }}>
                        <span className="sk-block" style={{ width: 260, height: 15 }} />
                        <div className="btn-row" style={{ marginTop: 8 }}>
                          <span className="sk-btn" />
                          <span className="sk-btn" />
                          <span className="sk-btn" />
                        </div>
                      </div>
                    </div>
                  )}

                  {modelChoice === "use" && modelConfirmed && !isPredictingModel && (
                    <div className="label-box">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                        <h3 style={{ margin: 0, fontSize: "1rem" }}>Hasil Pelabelan</h3>
                        <span className="hint mono" style={{ margin: 0 }}>
                          Menampilkan {labelPage * PAGE_SIZE + 1}–{Math.min((labelPage + 1) * PAGE_SIZE, labeledTableRows.length)} dari {labeledTableRows.length} data
                        </span>
                      </div>

                      <div className="dist-bar-wrap">
                        <b className="px-font" style={{ fontSize: "0.62rem", color: "var(--win-navy)" }}>
                          DISTRIBUSI HASIL PELABELAN ({labeledTableRows.length} DATA)
                        </b>
                        <div className="dist-stack">
                          {ALL_SEGS.map((seg) => {
                            const w = (classDistribution[seg] / Math.max(1, labeledTableRows.length)) * 100;
                            const active = noClassFilter || selectedClasses.includes(seg);
                            return (
                              <div
                                key={seg}
                                className="dist-seg"
                                style={{
                                  width: `${w}%`,
                                  background: COLOR[seg],
                                  opacity: active ? 1 : 0.28,
                                }}
                                title={`${seg}: ${classDistribution[seg]} HP`}
                              />
                            );
                          })}
                        </div>
                        <div className="dist-legend">
                          {ALL_SEGS.map((seg) => (
                            <span key={seg}>
                              <b style={{ color: COLOR[seg] }}>{seg}:</b> {classDistribution[seg]} HP ({pct(classDistribution[seg] / Math.max(1, labeledTableRows.length))})
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="scroll" style={{ marginTop: 10 }}>
                        <table className="tbl">
                          <thead>
                            <tr>
                              <th>No</th>
                              <th>Alternatif / Ponsel</th>
                              <th>Spesifikasi</th>
                              <th>Kelas</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pagedLabelRows.map((item, idx) => {
                              const rowNumber = labelPage * PAGE_SIZE + idx + 1;
                              return (
                                <tr key={item.key}>
                                  <td className="mono"><b>{rowNumber}</b></td>
                                  <td>
                                    {item.uid && <span className="badge" style={{ marginRight: 8 }}>{letter(item.uid)}</span>}
                                    <b>{item.name}</b>
                                  </td>
                                  <td className="mono" style={{ fontSize: "0.77rem", color: "var(--muted)" }}>{item.spec}</td>
                                  <td>
                                    <span className="chipseg" style={{ background: COLOR[item.predictedClass] }}>
                                      {item.predictedClass} {pct(item.probability)}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div className="btn-row" style={{ marginTop: 10 }}>
                        <button type="button" className="w95-btn w95-btn-sm" disabled={labelPage === 0} onClick={() => setLabelPage((p) => Math.max(0, p - 1))}>
                          &lt; Sebelumnya
                        </button>
                        <span className="hint mono" style={{ margin: "0 6px" }}>
                          Hal {labelPage + 1} / {totalLabelPages}
                        </span>
                        <button type="button" className="w95-btn w95-btn-sm" disabled={labelPage >= totalLabelPages - 1} onClick={() => setLabelPage((p) => Math.min(totalLabelPages - 1, p + 1))}>
                          Berikutnya &gt;
                        </button>
                      </div>

                      <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #d4d4d4" }}>
                        <p style={{ margin: "0 0 8px", fontWeight: 700, fontSize: "0.88rem" }}>
                          Pilih data berdasarkan kelas yang ingin dijadikan alternatif:
                        </p>
                        <div className="btn-row">
                          {SEGS.map((seg) => {
                            const checked = !noClassFilter && selectedClasses.includes(seg);
                            return (
                              <button
                                key={seg}
                                type="button"
                                className={`w95-btn ${checked ? "pressed w95-btn-navy" : ""}`}
                                aria-pressed={checked}
                                onClick={() => toggleClassCheckbox(seg)}
                              >
                                <span
                                  style={{
                                    width: 9,
                                    height: 9,
                                    background: COLOR[seg],
                                    border: "1px solid #ffffff",
                                    display: "inline-block",
                                  }}
                                />
                                <span>{checked ? `[✓] ${seg}` : `[ ] ${seg}`}</span>
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className={`w95-btn ${noClassFilter ? "pressed w95-btn-navy" : ""}`}
                            aria-pressed={noClassFilter}
                            onClick={handleSelectNoChoice}
                          >
                            {noClassFilter ? "[✓] Tidak memilih (Semua kelas)" : "Tidak memilih"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {modelChoice === "skip" && (
                    <div className="label-box">
                      <p className="hint" style={{ marginTop: 0 }}>
                        Pelabelan model dilewati. Sistem langsung memakai mode <b>Tidak memilih</b> sehingga semua kandidat dinilai bersama tanpa pemilahan kelas.
                      </p>
                      <button type="button" className="w95-btn pressed w95-btn-navy" aria-pressed={true}>
                        [✓] Tidak memilih
                      </button>
                    </div>
                  )}

                  <div className="w95-wiz-footer">
                    <button type="button" className="w95-btn" onClick={() => goView(2)}>
                      &lt; Back
                    </button>
                    <div className="btn-row">
                      <span className="hint" style={{ margin: 0 }}>
                        {modelChoice === null
                          ? "Pilih salah satu opsi di atas."
                          : isPredictingModel
                            ? "Model sedang memproses..."
                            : modelChoice === "use" && !modelConfirmed
                              ? "Klik Konfirmasi & Jalankan Model dulu."
                              : !canProceedSketch
                                ? "Pilih minimal satu kelas atau Tidak memilih."
                                : "Siap hitung peringkat."}
                      </span>
                      <button
                        type="button"
                        className="w95-btn w95-btn-primary"
                        disabled={!canProceedSketch || isBusy || alts.length === 0}
                        onClick={handleSketchNext}
                      >
                        {isRanking ? "Menghitung..." : "Next >"}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {view === 4 && (
                <section className="w95-sunken-panel">
                  <div className="panel-head">
                    <div>
                      <div className="panel-head-title">
                        <PixelTrophyIcon size={22} />
                        <h2>Langkah 4 dari 4 · Hasil Rekomendasi &amp; Peringkat TOPSIS</h2>
                      </div>
                      <p>
                        {finalResult
                          ? finalResult.usedModel
                            ? finalResult.noFilter
                              ? `Memeringkat ${rows.length} ponsel dari seluruh kelas hasil pelabelan model.`
                              : `Memeringkat ${rows.length} ponsel khusus kelas: ${finalResult.activeClasses.join(", ")}.`
                            : `Memeringkat ${rows.length} ponsel langsung tanpa filter kelas model.`
                          : "Menyiapkan peringkat akhir berdasarkan bobot Saaty pilihanmu."}
                      </p>
                    </div>
                    {finalResult && <span className="status-tag">{rows.length} ALTERNATIF</span>}
                  </div>

                  {isRanking || !finalResult ? (
                    <div aria-hidden="true">
                      <div className="sk-chart-box">
                        {SEGS.map((seg, idx) => (
                          <div className="sk-chart-lane" key={seg}>
                            <span className="sk-block" style={{ width: 84, height: 16 }} />
                            <span className="sk-block" style={{ width: `${55 + idx * 14}%`, height: 26 }} />
                          </div>
                        ))}
                      </div>
                      <div className="split-even">
                        <div>
                          <span className="sk-block" style={{ width: "80%", height: 18, marginBottom: 12 }} />
                          {Array.from({ length: 4 }).map((_, idx) => (
                            <div key={idx} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                              <span className="sk-block" style={{ width: 26, height: 22 }} />
                              <span className="sk-block" style={{ flex: 1, height: 22 }} />
                              <span className="sk-block" style={{ width: 52, height: 22 }} />
                            </div>
                          ))}
                        </div>
                        <div>
                          <span className="sk-block" style={{ width: 150, height: 18, marginBottom: 12 }} />
                          {Array.from({ length: 6 }).map((_, idx) => (
                            <div key={idx} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                              <span className="sk-block" style={{ width: 24, height: 20 }} />
                              <span className="sk-block" style={{ flex: 1, height: 20 }} />
                              <span className="sk-block" style={{ width: 46, height: 20 }} />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {winner && (
                        <div className="winner-card">
                          <div className="confetti-layer" aria-hidden="true">
                            {CONFETTI_BITS.map((bit, idx) => (
                              <span
                                key={idx}
                                className="confetti-bit"
                                style={{ left: bit.left, background: bit.color, animationDelay: bit.delay }}
                              />
                            ))}
                          </div>
                          <div style={{ position: "relative", zIndex: 1 }}>
                            <span className="winner-tag">
                              <PixelTrophyIcon size={13} />
                              {winner.uid ? "KANDIDATMU JADI JUARA #1!" : "JUARA #1 TERBAIK"}
                            </span>
                            <h3>{winner.name}</h3>
                            <p className="winner-spec">{winner.sub}</p>
                            <p className="winner-reason">
                              Unggul karena paling sesuai dengan prioritas utamamu:{" "}
                              <b>{topPriorities[0]?.name} ({pct(topPriorities[0]?.w ?? 0)})</b> dan{" "}
                              <b>{topPriorities[1]?.name} ({pct(topPriorities[1]?.w ?? 0)})</b>.
                            </p>
                          </div>
                          <div className="winner-score">
                            <span>SKOR KECOCOKAN</span>
                            <strong>
                              <AnimNum value={Math.round(winner.closeness * 100)} />/100
                            </strong>
                            <small>
                              Nilai TOPSIS V = <AnimNum value={winner.closeness} decimals={4} />
                            </small>
                          </div>
                        </div>
                      )}

                      {winner && compareTarget && (
                        <div className="compare-strip">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                            <b className="px-font" style={{ fontSize: "0.64rem", color: "var(--win-navy)" }}>
                              HEAD-TO-HEAD: #{winner.rank} {winner.name} VS #{compareTarget.rank} {compareTarget.name}
                            </b>
                            <span className="mono" style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                              Selisih skor V: {f(Math.abs(winner.closeness - compareTarget.closeness), 3)}
                            </span>
                          </div>
                          <div className="compare-grid">
                            {[
                              { l: "RAM", a: `${winner.specs.ram} GB`, b: `${compareTarget.specs.ram} GB` },
                              { l: "STORAGE", a: `${winner.specs.storage} GB`, b: `${compareTarget.specs.storage} GB` },
                              { l: "BATERAI", a: `${winner.specs.battery}`, b: `${compareTarget.specs.battery}` },
                              { l: "KAMERA", a: `${winner.specs.camera} MP`, b: `${compareTarget.specs.camera} MP` },
                              { l: "HARGA", a: `$${winner.specs.price}`, b: `$${compareTarget.specs.price}` },
                            ].map((item) => (
                              <div className="compare-cell" key={item.l}>
                                <span>{item.l}</span>
                                <div className="compare-vals">
                                  <b style={{ color: "var(--win-navy)" }}>{item.a}</b>
                                  <small style={{ color: "var(--muted)" }}>vs</small>
                                  <b>{item.b}</b>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <PriceMap
                        phones={phones}
                        marks={alts.map((a, i) => ({ price: a.input.price as number, label: LET[i] }))}
                        segment={singleSelectedSeg}
                        top={topIds}
                      />

                      <div className="split-even">
                        <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                          <span className="w95-groupbox-title">POSISI KANDIDAT PILIHANMU</span>
                          <div className="scroll" style={{ background: "#ffffff" }}>
                            <table className="tbl">
                              <thead>
                                <tr>
                                  <th></th>
                                  <th>Kandidat</th>
                                  <th>{finalResult.usedModel ? "Kelas Model" : "Status"}</th>
                                  <th>Urutan</th>
                                  <th>Skor V</th>
                                </tr>
                              </thead>
                              <tbody>
                                {alts.map((a, i) => {
                                  const r = rows.find((x) => x.uid === a.uid);
                                  return (
                                    <tr key={a.uid}>
                                      <td><span className="badge">{LET[i]}</span></td>
                                      <td><b>{a.name}</b></td>
                                      <td>
                                        {finalResult.usedModel && r?.predictedClass ? (
                                          <span className="chipseg" style={{ background: COLOR[r.predictedClass] }}>
                                            {r.predictedClass} {pct(userPredictions[a.uid].probabilities[r.predictedClass])}
                                          </span>
                                        ) : (
                                          <span className="hint" style={{ margin: 0 }}>Tanpa model</span>
                                        )}
                                      </td>
                                      <td className="mono"><b>#{r?.rank}</b> / {rows.length}</td>
                                      <td className="mono"><b>{f(r?.closeness ?? 0, 3)}</b></td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        <div className="w95-groupbox" style={{ marginBottom: 0 }}>
                          <span className="w95-groupbox-title">10 BESAR PERINGKAT TOPSIS</span>
                          <ol className="rank">
                            {[...top, ...mine].map((r, i) => (
                              <li
                                key={r.key}
                                className={r.uid ? "rk me" : "rk"}
                                style={{
                                  animationDelay: `${Math.min(i, 12) * 55}ms`,
                                  marginTop: r.uid && i >= top.length && i === top.length ? 12 : undefined,
                                }}
                              >
                                <span className="n">{r.uid ? letter(r.uid) : r.rank}</span>
                                <span className="nm">
                                  <b>{r.name}</b>
                                  <small>{r.uid ? `Urutan #${r.rank} · ` : ""}{r.sub}</small>
                                </span>
                                <span className="bar"><i style={{ width: `${r.closeness * 100}%` }} /></span>
                                <span className="v">{f(r.closeness, 3)}</span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="w95-wiz-footer">
                    <button type="button" className="w95-btn" onClick={() => goView(3)}>
                      &lt; Back
                    </button>
                    <div className="btn-row">
                      <button type="button" className="w95-btn" onClick={() => goView("proof")}>
                        Lihat Bukti Evaluasi
                      </button>
                      <button type="button" className="w95-btn w95-btn-primary" onClick={() => goView("start")}>
                        Finish (Sesi Baru)
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {view === "proof" && proof}
            </div>
          </main>
        </div>

        <div className="w95-statusbar" role="status">
          <div className="w95-status-cell">
            Status: {isBusy ? "Memproses..." : "Siap"} · Langkah {view === "start" ? "0" : view === "proof" ? "Evaluasi" : view}/4
          </div>
          <div className="w95-status-cell">
            AHP CR: {f(analysis.cr, 3)} ({analysis.consistent ? "Konsisten ≤ 0,1" : "Belum Konsisten"})
          </div>
          <div className="w95-status-cell">
            Asyraf Pramudya Azhar AB &amp; Reefat Rabani Izzan · 663 HP
          </div>
        </div>
      </div>

      <footer className="w95-taskbar" onClick={(e) => e.stopPropagation()}>
        <div className="w95-task-left">
          <button
            type="button"
            className={`w95-start-btn ${startMenuOpen ? "open" : ""}`}
            aria-expanded={startMenuOpen}
            onClick={() => setStartMenuOpen((o) => !o)}
          >
            <PixelPhoneIcon size={14} />
            START
          </button>

          <div className="w95-task-tab">
            <PixelChipIcon size={13} />
            <span>SPK Smartphone — {view === "start" ? "Beranda" : view === "proof" ? "Evaluasi" : `Langkah ${view}/4`}</span>
          </div>

          {startMenuOpen && (
            <div className="w95-start-menu" role="menu">
              <div className="w95-start-strip">SPK 98</div>
              <div className="w95-start-items">
                <button type="button" className="w95-start-item" onClick={() => goView("start")}>
                  <PixelPhoneIcon size={14} /> Beranda Wizard
                </button>
                <button type="button" className="w95-start-item" onClick={startTemplate}>
                  <PixelChipIcon size={14} /> Muat Template Cepat
                </button>
                <button type="button" className="w95-start-item" onClick={() => { setStartMenuOpen(false); setDeskModal("dataset"); }}>
                  <PixelDbIcon size={14} /> Inspector Dataset 663
                </button>
                <button type="button" className="w95-start-item" onClick={() => { setStartMenuOpen(false); setDeskModal("guide"); }}>
                  <PixelFileIcon size={14} /> Cara Pakai (Notepad)
                </button>
                <button type="button" className="w95-start-item" onClick={() => goView("proof")}>
                  <PixelTrophyIcon size={14} /> Bukti &amp; Evaluasi Model
                </button>
                <button type="button" className="w95-start-item" onClick={startManual}>
                  <PixelWarnIcon size={14} /> Reset Sesi Kosong
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="w95-task-right">
          <button
            type="button"
            className={`w95-tray-toggle ${crtOn ? "on" : ""}`}
            title="Nyalakan / matikan efek garis monitor tabung CRT"
            onClick={() => setCrtOn((c) => !c)}
          >
            CRT:{crtOn ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            className={`w95-tray-toggle ${showBot ? "on" : ""}`}
            title="Tampilkan / sembunyikan Asisten Chippy 8-bit"
            onClick={() => setShowBot((b) => !b)}
          >
            BOT
          </button>

          <div className="w95-cpu-box" title={isBusy ? "CPU Load: Tinggi (Model aktif)" : "CPU Load: Normal"}>
            {cpuBars.map((h, i) => (
              <span
                key={i}
                className={`w95-cpu-bar ${isBusy && h > 72 ? "hot" : ""}`}
                style={{ height: `${Math.round((h / 100) * 18)}px` }}
              />
            ))}
          </div>

          <div className="w95-tray">
            <span className={`w95-tray-led ${isBusy ? "busy" : ""}`} />
            <span>{clock}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}