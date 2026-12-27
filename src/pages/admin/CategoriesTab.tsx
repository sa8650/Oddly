import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Button, Card, Input, Label, Spinner, Badge } from "../../components/ui";
import { Plus, Pencil, Ban, Save } from "lucide-react";

export function CategoriesTab() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ slug: "", name: "", color: "#3b82f6", description: "", sortOrder: "0", isRestricted: false });
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = () => {
    setLoading(true);
    api.get<{ items: any[] }>("/api/admin/categories").then((d) => setItems(d.items || [])).catch(() => {}).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const saveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.post("/api/admin/categories", { slug: draft.slug, name: draft.name, color: draft.color, description: draft.description, sortOrder: Number(draft.sortOrder), isRestricted: draft.isRestricted });
      setMsg({ tone: "ok", text: "Category created." });
      setCreating(false);
      setDraft({ slug: "", name: "", color: "#3b82f6", description: "", sortOrder: "0", isRestricted: false });
      load();
    } catch (e: any) { setMsg({ tone: "err", text: e?.message || "Could not create category" }); }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.put(`/api/admin/categories/${editing.slug}`, {
        name: editing.name, description: editing.description, color: editing.color, sortOrder: Number(editing.sort_order ?? 0), isRestricted: !!editing.is_restricted,
      });
      setMsg({ tone: "ok", text: "Category updated." });
      setEditing(null);
      load();
    } catch (e: any) { setMsg({ tone: "err", text: e?.message || "Update failed" }); }
  };

  const deactivate = async (slug: string) => {
    if (!window.confirm(`Deactivate category "${slug}"?`)) return;
    await api.delete(`/api/admin/categories/${slug}`).catch((e) => alert(e?.message));
    load();
  };

  if (loading) return <div className="flex justify-center py-16"><Spinner /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">{items.length} categories</h3>
        <Button onClick={() => { setCreating((v) => !v); setEditing(null); }}><Plus size={15} /> New category</Button>
      </div>

      {msg && <div className={`rounded-xl p-3 text-sm font-semibold ${msg.tone === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{msg.text}</div>}

      {creating && (
        <Card className="p-5">
          <h4 className="text-sm font-bold">New category</h4>
          <form onSubmit={saveNew} className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <Label>Slug</Label>
              <Input required pattern="[a-z0-9-]+" value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })} placeholder="sports" className="mt-1.5" />
            </div>
            <div>
              <Label>Name</Label>
              <Input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Sports" className="mt-1.5" />
            </div>
            <div>
              <Label>Color</Label>
              <Input value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} placeholder="#3b82f6" className="mt-1.5" />
            </div>
            <div>
              <Label>Sort order</Label>
              <Input type="number" min="0" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })} className="mt-1.5" />
            </div>
            <div className="col-span-2">
              <Label>Description</Label>
              <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Optional description" className="mt-1.5" />
            </div>
            <label className="col-span-2 flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={draft.isRestricted} onChange={(e) => setDraft({ ...draft, isRestricted: e.target.checked })} className="h-4 w-4 rounded accent-violet-600" />
              Restricted (requires compliance approval before markets open)
            </label>
            <div className="col-span-2 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit">Create</Button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((c) => (
          <Card key={c.slug} className="p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-block h-4 w-4 rounded-md" style={{ backgroundColor: c.color || "#3b82f6" }} />
                <div>
                  <div className="text-sm font-bold">{c.name}</div>
                  <div className="text-[11px] text-muted-foreground">@{c.slug}</div>
                </div>
              </div>
              <Badge tone={c.is_active ? "success" : "neutral"}>{c.is_active ? "Active" : "Inactive"}</Badge>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>Sort {c.sort_order}</span>
              {c.is_restricted && <Badge tone="warning">Restricted</Badge>}
            </div>
            {c.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{c.description}</p>}
            {editing?.slug === c.slug ? (
              <form onSubmit={saveEdit} className="mt-3 space-y-2">
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="h-9 text-xs" />
                <Input value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} placeholder="#3b82f6" className="h-9 text-xs" />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                  <Button type="submit" size="sm"><Save size={13} /> Save</Button>
                </div>
              </form>
            ) : (
              <div className="mt-3 flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => { setEditing({ ...c }); setCreating(false); }}><Pencil size={13} /> Edit</Button>
                <Button variant="ghost" size="sm" onClick={() => deactivate(c.slug)}><Ban size={13} /> Deactivate</Button>
              </div>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
