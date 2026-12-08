import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon, PageSkeleton, timeAgo } from "../../components/ui";
import { desk, Project } from "../api";
import { useDesk } from "../DeskApp";
import { Empty, Pill, StageBar, typeOf } from "../components";

export default function ClientHome() {
  const { me, catalog } = useDesk();
  const nav = useNavigate();
  const [items, setItems] = useState<Project[] | null>(null);
  useEffect(() => { desk.get<Project[]>("/projects").then(setItems); }, []);
  if (!items) return <PageSkeleton />;
  const waiting = items.reduce((a, p) => a + p.summary.client_review, 0);
  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Your projects</div><h1>Hi, {me.name.split(" ")[0]}</h1>
        <p>{waiting ? <>You have <b>{waiting} script{waiting > 1 ? "s" : ""}</b> waiting for your review.</> : "Nothing needs your review right now. We'll let you know when new scripts are ready."}</p></div></div>
      {items.length === 0 ? <Empty title="No projects yet">Your projects will appear here once your account manager sets them up.</Empty> : (
        <div className="clientgrid">
          {items.map((p) => {
            const t = typeOf(catalog, p.creative_type);
            const s = p.summary;
            return (
              <button key={p.id} className="card clientcard pcard" onClick={() => nav(`/desk/p/${p.id}`)}>
                <div className="row"><b className="grow" style={{ fontSize: 16, textAlign: "left" }}>{p.title}</b>
                  {s.client_review ? <Pill k="client_review">{s.client_review} to review</Pill> : p.status === "delivered" ? <Pill k="p_delivered">Delivered</Pill> : s.changes_requested ? <Pill k="changes_requested">Being revised</Pill> : <Pill k="scripting">In progress</Pill>}</div>
                <p className="small muted" style={{ textAlign: "left", margin: "6px 0 14px" }}>{p.quantity > 1 ? `${p.quantity} × ` : ""}{t.label}</p>
                <StageBar s={s} />
                <div className="row small muted" style={{ marginTop: 10 }}><span className="grow" style={{ textAlign: "left" }}>{s.approved} of {s.total} approved · {s.delivered} delivered</span><span>{timeAgo(p.updated_at)}</span><Icon.arrow /></div>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
