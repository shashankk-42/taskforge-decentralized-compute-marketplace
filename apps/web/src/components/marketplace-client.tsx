"use client";

import { useCallback, useEffect, useState } from "react";
import { GpuInstanceCard } from "@/components/gpu-instance-card";
import { API_BASE, fetchMarketplace, type MarketplaceLender } from "@/lib/api";

export function MarketplaceClient() {
  const [lenders, setLenders] = useState<MarketplaceLender[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [gpu, setGpu] = useState("");
  const [vramMin, setVramMin] = useState("");
  const [ramMin, setRamMin] = useState("");
  const [os, setOs] = useState("");
  const [status, setStatus] = useState("online");
  const [sort, setSort] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = {};
      if (gpu) params.gpu = gpu;
      if (vramMin) params.vram_min = vramMin;
      if (ramMin) params.ram_min = ramMin;
      if (os) params.os = os;
      if (status) params.status = status;
      if (sort) params.sort = sort;

      const data = await fetchMarketplace(params);
      setLenders(data.lenders);
      setTotal(data.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load marketplace");
      setLenders([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [gpu, vramMin, ramMin, os, status, sort]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
      <aside className="tf-card h-fit space-y-4">
        <h3 className="font-display text-lg text-accent">Filters</h3>

        <label className="block text-sm">
          <span className="text-slate-600">GPU model</span>
          <input
            className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"
            placeholder="RTX 4090"
            value={gpu}
            onChange={(e) => setGpu(e.target.value)}
          />
        </label>

        <label className="block text-sm">
          <span className="text-slate-600">Min VRAM (GB)</span>
          <input
            type="number"
            min={0}
            className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"
            placeholder="8"
            value={vramMin}
            onChange={(e) => setVramMin(e.target.value)}
          />
        </label>

        <label className="block text-sm">
          <span className="text-slate-600">Min RAM (GB)</span>
          <input
            type="number"
            min={0}
            className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"
            placeholder="16"
            value={ramMin}
            onChange={(e) => setRamMin(e.target.value)}
          />
        </label>

        <label className="block text-sm">
          <span className="text-slate-600">Operating system</span>
          <select
            className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"
            value={os}
            onChange={(e) => setOs(e.target.value)}
          >
            <option value="">Any OS</option>
            <option value="ubuntu 22">Ubuntu 22.04</option>
            <option value="ubuntu 20">Ubuntu 20.04</option>
            <option value="windows">Windows</option>
          </select>
        </label>

        <label className="block text-sm">
          <span className="text-slate-600">Availability</span>
          <select
            className="mt-1 w-full rounded-lg border border-border bg-muted px-3 py-2"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All</option>
            <option value="online">Available now</option>
            <option value="busy">Busy</option>
            <option value="offline">Offline</option>
          </select>
        </label>

        <div className="flex gap-2">
          <button type="button" onClick={load} className="btn-primary flex-1 py-2 text-sm">
            Apply
          </button>
          <button
            type="button"
            className="btn-secondary flex-1 py-2 text-sm"
            onClick={() => {
              setGpu("");
              setVramMin("");
              setRamMin("");
              setOs("");
              setStatus("online");
              setSort("");
            }}
          >
            Reset
          </button>
        </div>
      </aside>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-slate-600">
            {loading ? "Loading…" : `${total} GPU${total === 1 ? "" : "s"} shown`}
          </p>
          <label className="flex items-center gap-2 text-sm">
            Sort by
            <select
              className="rounded-lg border border-border bg-card px-2 py-1"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="">Default</option>
              <option value="rating">Best rating</option>
              <option value="jobs">Most jobs</option>
              <option value="speed">Highest VRAM</option>
              <option value="price">Lowest price</option>
            </select>
          </label>
        </div>

        {error ? (
          <div className="tf-card border-red-200 bg-red-50 text-red-800">
            <p className="font-semibold">Could not load marketplace</p>
            <p className="mt-1 text-sm">{error}</p>
            <p className="mt-2 text-sm text-red-700">
              Check that <code>{API_BASE}/health</code> opens on this device and that the PC is
              reachable over Wi-Fi.
            </p>
            <button type="button" onClick={load} className="btn-primary mt-4 text-sm">
              Retry
            </button>
          </div>
        ) : null}

        {loading && !error ? (
          <div className="grid gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="tf-card h-40 animate-pulse bg-muted" />
            ))}
          </div>
        ) : null}

        {!loading && !error && lenders.length === 0 ? (
          <div className="tf-card text-center text-slate-600">
            {status === "online"
              ? "No GPUs are online. Register your laptop with `taskforge register`, then keep `taskforge start` running and refresh this page."
              : "No GPUs match your filters. Try changing the filters or choose “Available now” to see rentable GPUs."}
          </div>
        ) : null}

        {!loading && !error && lenders.length > 0 ? (
          <div className="grid gap-4">
            {lenders.map((lender) => (
              <GpuInstanceCard key={lender.id} lender={lender} />
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}
