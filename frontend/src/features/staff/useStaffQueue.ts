import { useEffect, useRef, useState } from "react";
import { fetchStaffQueue, updateStaffQueue, updateTicketChecklist } from "../../services/staff";
import type { StaffAction, StaffQueue } from "../../services/staff";
import { subscribeQueueUpdates } from "../../services/queueRealtime";
import type { RealtimeStatus } from "../../services/queueRealtime";

export function useStaffQueue(enabled: boolean) {
  const [data, setData] = useState<StaffQueue | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("connecting");
  const drainUpdates = useRef<() => void>(() => {});
  const lock = useRef(false);
  const savingChecklist = useRef(false);
  const pendingChecklist = useRef<{ id: string; checkedServices: string[] } | null>(null);
  const revision = useRef(0);
  const epoch = useRef(0);

  useEffect(() => {
    const generation = ++epoch.current;
    let pending = false;
    let queued = false;
    async function load() {
      if (!enabled || generation !== epoch.current) return;
      if (pending || lock.current || savingChecklist.current) { queued = true; return; }
      pending = true;
      queued = false;
      const version = revision.current;
      try {
        const result = await fetchStaffQueue();
        if (generation === epoch.current && version === revision.current) {
          setData(result);
          setError("");
        }
      } catch (reason) {
        if (generation === epoch.current && version === revision.current)
          setError(reason instanceof Error ? reason.message : "Unable to load the queue.");
      } finally {
        pending = false;
        if (queued && generation === epoch.current && !lock.current && !savingChecklist.current) void load();
      }
    }
    drainUpdates.current = () => { if (queued) void load(); };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const unsubscribe = enabled ? subscribeQueueUpdates(() => void load(), setRealtimeStatus) : () => {};
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      epoch.current = generation + 1;
      unsubscribe();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, retry]);

  async function flushChecklist(generation: number) {
    if (savingChecklist.current) return;
    savingChecklist.current = true;
    try {
      while (pendingChecklist.current && generation === epoch.current && !lock.current) {
        const target = pendingChecklist.current;
        pendingChecklist.current = null;
        try {
          const saved = await updateTicketChecklist(target.id, target.checkedServices);
          if (generation === epoch.current && !pendingChecklist.current && !lock.current) {
            setData((prev) =>
              prev && prev.current?.id === target.id
                ? { ...prev, current: { ...prev.current, checkedServices: saved.checkedServices } }
                : prev,
            );
            setError("");
          }
        } catch (reason) {
          if (generation === epoch.current && !lock.current) {
            setError(reason instanceof Error ? reason.message : "Unable to save checklist.");
            try {
              const result = await fetchStaffQueue();
              if (generation === epoch.current && !lock.current) setData(result);
            } catch {
              // Keep the save error visible; staff can refresh manually.
            }
          }
          pendingChecklist.current = null;
          break;
        }
      }
    } finally {
      savingChecklist.current = false;
      if (generation === epoch.current && !lock.current) drainUpdates.current();
    }
  }

  function updateChecklist(id: string, checkedServices: string[]) {
    if (!enabled || lock.current) return;
    const generation = epoch.current;
    revision.current++;
    setData((prev) =>
      prev && prev.current?.id === id
        ? { ...prev, current: { ...prev.current, checkedServices } }
        : prev,
    );
    pendingChecklist.current = { id, checkedServices };
    void flushChecklist(generation);
  }

  async function act(action: StaffAction, id?: string) {
    if (!enabled || lock.current) return false;
    pendingChecklist.current = null;
    lock.current = true;
    revision.current++;
    const generation = epoch.current;
    setBusy(true);
    setNotice("");
    let failure = "";
    try {
      await updateStaffQueue(action, id, !data?.paused);
    } catch (reason) {
      failure = reason instanceof Error ? reason.message : "Unable to update the visit.";
    }
    // Refresh after both success and conflict; never leave an optimistic status on screen.
    try {
      const result = await fetchStaffQueue();
      if (generation === epoch.current) setData(result);
    } catch {
      failure ||= "The action was saved, but the queue could not be refreshed. Refresh before continuing.";
    } finally {
      lock.current = false;
      if (generation === epoch.current) {
        setBusy(false);
        setError(failure);
        if (!failure) setNotice(action === "recall" ? "Student called again." : "Queue updated successfully.");
        drainUpdates.current();
      }
    }
    return !failure;
  }
  return { data, error, notice, busy, realtimeStatus, act, updateChecklist, refresh: () => setRetry((value) => value + 1) };
}
