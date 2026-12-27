import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Button, Input, Label, Modal, Spinner, Select } from "../../components/ui";

export function CreateMarketModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [categories, setCategories] = useState<{ slug: string; name: string; color: string }[]>([]);
  const [question, setQuestion] = useState("");
  const [shortDescription, setShortDescription] = useState("");
  const [description, setDescription] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [liquidity, setLiquidity] = useState("20000");
  const [feeBps, setFeeBps] = useState("0");
  const [minOrder, setMinOrder] = useState("10");
  const [maxOrder, setMaxOrder] = useState("1000000");
  const [closesAt, setClosesAt] = useState("");
  const [resolutionCriteria, setResolutionCriteria] = useState("");
  const [resolutionSource, setResolutionSource] = useState("");
  const [autoPublish, setAutoPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api.get<{ items: { slug: string; name: string; color: string }[] }>("/api/markets/categories")
      .then((d) => {
        setCategories(d.items || []);
        if (d.items?.[0] && !categorySlug) setCategorySlug(d.items[0].slug);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const closes = closesAt ? Math.floor(new Date(closesAt).getTime() / 1000) : undefined;
      await api.post("/api/markets", {
        question,
        shortDescription: shortDescription || undefined,
        description: description || undefined,
        categorySlug,
        liquidity: Number(liquidity),
        feeBps: Number(feeBps),
        minOrderCredits: Number(minOrder),
        maxOrderCredits: Number(maxOrder),
        resolutionCriteria: resolutionCriteria || undefined,
        resolutionSource: resolutionSource || undefined,
        closesAt: closes,
        autoPublish: autoPublish || undefined,
      });
      onCreated();
    } catch (e: any) {
      setError(e?.message || "Could not create market");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New market" wide>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label htmlFor="question">Question *</Label>
          <Input id="question" required minLength={10} maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Will X happen by Y?" className="mt-1.5" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="category">Category *</Label>
            <Select id="category" required value={categorySlug} onChange={(e) => setCategorySlug(e.target.value)} className="mt-1.5">
              {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="liquidity">Liquidity (credits)</Label>
            <Input id="liquidity" type="number" required min="1000" max="1000000000" step="1000" value={liquidity} onChange={(e) => setLiquidity(e.target.value)} className="mt-1.5" />
          </div>
        </div>
        <div>
          <Label htmlFor="shortDescription">Short description</Label>
          <Input id="shortDescription" maxLength={200} value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} placeholder="One liner" className="mt-1.5" />
        </div>
        <div>
          <Label htmlFor="description">Description</Label>
          <textarea id="description" rows={3} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1.5 w-full resize-none rounded-xl border border-border bg-bg-inset px-3.5 py-2.5 text-sm" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="resolutionCriteria">Resolution criteria</Label>
            <textarea id="resolutionCriteria" rows={2} maxLength={1000} value={resolutionCriteria} onChange={(e) => setResolutionCriteria(e.target.value)} className="mt-1.5 w-full resize-none rounded-xl border border-border bg-bg-inset px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <Label htmlFor="resolutionSource">Resolution source</Label>
            <Input id="resolutionSource" maxLength={300} value={resolutionSource} onChange={(e) => setResolutionSource(e.target.value)} placeholder="e.g. official announcement" className="mt-1.5" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <Label htmlFor="minOrder">Min order</Label>
            <Input id="minOrder" type="number" required min="1" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="maxOrder">Max order</Label>
            <Input id="maxOrder" type="number" required min="1" value={maxOrder} onChange={(e) => setMaxOrder(e.target.value)} className="mt-1.5" />
          </div>
          <div>
            <Label htmlFor="feeBps">Fee (bps)</Label>
            <Input id="feeBps" type="number" min="0" max="1000" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} className="mt-1.5" />
          </div>
        </div>
        <div>
          <Label htmlFor="closesAt">Closes at</Label>
          <Input id="closesAt" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} className="mt-1.5" min={new Date(Date.now() + 60000).toISOString().slice(0, 16)} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={autoPublish} onChange={(e) => setAutoPublish(e.target.checked)} className="h-4 w-4 rounded accent-violet-600" />
          <span>Publish immediately (super-admin only)</span>
        </label>

        {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{error}</div>}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !question || !categorySlug}>{busy ? <Spinner /> : "Create market"}</Button>
        </div>
      </form>
    </Modal>
  );
}
