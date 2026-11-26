"use client";
import Link from "next/link";
import { catalogue } from "@/lib/catalogue";
import type { Exchange, ExchangeConfirmation } from "@/lib/store";
import Image from "next/image";
import { Streamdown } from "streamdown";
import { ShopDesk } from "./shop-desk";
import { useCallback, useEffect, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, type UIMessage } from "ai";
import {
  Trash2,
  MessageSquare,
  ClipboardList,
  ShieldCheck,
  Activity,
  FlaskConical,
  ArrowUp,
  Package,
  ChevronRight,
  CheckCircle2,
  Clock3,
} from "lucide-react";
import { tools, statuses, zhError, toolCallLabel } from "@/lib/zh";
import { POLICY } from "@/lib/fixtures";
import {
  agentLabels,
  modeLabels,
  type ModeRequest,
} from "@/lib/agents/registry";
type Row = { id: string; scenario: string; created_at: string };
type Event = {
  id: string;
  kind: string;
  created_at: string;
  detail: {
    actor?: string;
    role?: string;
    reason?: string;
    text?: string;
    message?: string;
    tool?: string;
    callId?: string;
    input?: unknown;
    output?: unknown;
    durationMs?: number;
    error?: string;
    agent?: string;
    invocationId?: string;
    mode?: string;
  };
};
type Run = {
  id: string;
  case_id: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  step_count: number;
  input_tokens: number;
  output_tokens: number;
  error?: string;
  order_number?: string;
  events?: Event[];
  mode?: ModeRequest;
  route_reason?: string;
};
type View = {
  shopOrderId?: string;
  customerReport?: {
    description: string;
    quantity: number | null;
    customerReply?: string;
  };
  aftersales?: {
    request_kind?: string;
    id: string;
    state: string;
    carrier: string | null;
    tracking: string | null;
  } | null;
  id: string;
  scenario: string;
  order: {
    number: string;
    customer: string;
    item: string;
    sku: string;
    unitPriceCents: number;
    purchased: number;
    delivered: string;
  };
  stock: number;
  running: boolean;
  reviewer: boolean;
  reviewerRole: "support" | "manager" | null;
  messages: UIMessage[];
  proposal: null | {
    exchange: Exchange | null;
    id: string;
    quantity: number;
    reason: string;
    assigned_role: "support" | "manager";
    review_state: "review" | "awaiting_info";
    review_version: number;
    amount_cents: number;
    route_reason: string;
    deadline_at: string | null;
    reminded_at: string | null;
    overdue_at: string | null;
    info_question: string | null;
    info_answer: string | null;
    status: string;
  };
  receipt: null | { id: string; quantity: number };
  events: Event[];
};
type Report = {
  id: string;
  mode: string;
  split: string;
  createdAt: string;
  model: string;
  datasetHash: string;
  passed: number;
  total: number;
  results: {
    id: string;
    title: string;
    passed: boolean;
    failures: string[];
    latencyMs: number;
    inputTokens: number;
    outputTokens: number;
    review: string;
    measured?: boolean;
    evidence?: unknown[];
    finalState?: unknown;
    reply?: string;
  }[];
};
const scenarioNames: Record<string, string> = {
  shop: "店铺售后申请",
  premium: "高金额补发 · 主管审核",
  damaged: "破损补发",
  missing: "信息待补充",
  expired: "超过售后期限",
  stock: "补发库存不足",
};
const prompts: Record<string, string> = {
  premium:
    "请核查这份高金额订单，为破损的 1 件商品提出补发方案，并说明审核要求。",
  damaged: "请核查订单、政策和库存，为破损的 1 个杯子提出补发方案。",
  missing: "收到的商品有破损，请协助处理。",
  expired: "请核查这个订单是否可以补发。",
  stock: "杯子破损了，请核查是否有库存可以补发。",
};
const nav = [
  ["requests", "售后申请", ClipboardList],
  ["chat", "售后会话", MessageSquare],
  ["cases", "工单详情", ClipboardList],
  ["approvals", "老板确认", ShieldCheck],
  ["runs", "运行记录", Activity],
  ["evals", "评测中心", FlaskConical],
] as const;
const time = (s: string) =>
  new Date(s).toLocaleString("zh-CN", { hour12: false });
async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "请求失败");
  return d;
}
export function SupportDesk() {
  const [tab, setTab] = useState("requests"),
    [rows, setRows] = useState<Row[]>([]),
    [selected, setSelected] = useState(""),
    [view, setView] = useState<View | null>(null),
    [runs, setRuns] = useState<Run[]>([]),
    [detail, setDetail] = useState<Run | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [token, setToken] = useState(""),
    [role, setRole] = useState<"support" | "manager">("manager"),
    [reports, setReports] = useState<Report[]>([]),
    [allViews, setAllViews] = useState<View[]>([]),
    [reportId, setReportId] = useState("");
  const [requestFocus, setRequestFocus] = useState("");
  const load = useCallback(async () => {
    const list = await api<Row[]>("/api/cases");
    setRows(list);
    return list;
  }, []);
  useEffect(() => {
    void api<Row[]>("/api/cases")
      .then((list) => {
        setRows(list);
        if (list[0]) setSelected(list[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);
  const refresh = useCallback(async () => {
    if (!selected) return;
    const [v, r] = await Promise.all([
      api<View>(`/api/cases/${selected}`),
      api<Run[]>(`/api/runs?caseId=${selected}`),
    ]);
    setView(v);
    if (tab !== "runs") setRuns(r);
  }, [selected, tab]);
  useEffect(() => {
    void Promise.resolve()
      .then(refresh)
      .catch((e) => setError(e.message));
    const t = setInterval(() => void refresh().catch(() => {}), 1500);
    return () => clearInterval(t);
  }, [refresh]);
  useEffect(() => {
    if (!selected) return;
    if (tab === "runs")
      void api<Run[]>("/api/runs")
        .then(setRuns)
        .catch((e) => setError(e.message));
    if (tab === "approvals")
      void api<Row[]>("/api/cases?includeArchived=1")
        .then((list) =>
          Promise.all(list.map((r) => api<View>(`/api/cases/${r.id}`))),
        )
        .then(setAllViews)
        .catch((e) => setError(e.message));
    if (tab === "evals")
      void api<Report[]>("/api/evaluations")
        .then(setReports)
        .catch((e) => setError(e.message));
  }, [tab, selected, rows]);
  useEffect(() => {
    if (tab !== "approvals") return;
    const timer = setInterval(() => {
      void api<Row[]>("/api/cases?includeArchived=1")
        .then((list) =>
          Promise.all(list.map((r) => api<View>(`/api/cases/${r.id}`))),
        )
        .then(setAllViews)
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [tab, rows]);
  async function information(
    v: View,
    action: "request" | "answer",
    text: string,
  ) {
    await act(async () => {
      await api("/api/approvals/info", {
        caseId: v.id,
        proposalId: v.proposal!.id,
        version: v.proposal!.review_version,
        action,
        text,
      });
      setAllViews(
        await api<Row[]>("/api/cases?includeArchived=1").then((list) =>
          Promise.all(list.map((r) => api<View>(`/api/cases/${r.id}`))),
        ),
      );
    });
  }
  async function act(work: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  async function removeConversation(id: string) {
    if (
      !window.confirm(
        "从会话列表删除这条会话？售后申请、审批和发货记录会保留；关联申请可通过“打开工单”重新显示。",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/cases/${id}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const remaining = await load();
      if (selected === id) {
        setView(null);
        setRuns([]);
        setDetail(null);
        setSelected(remaining[0]?.id ?? "");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }
  async function decision(
    v: View,
    approved: boolean,
    confirmation?: ExchangeConfirmation,
  ) {
    await act(async () => {
      await api("/api/decisions", {
        caseId: v.id,
        proposalId: v.proposal!.id,
        approved,
        confirmation,
        version: v.proposal!.review_version,
      });
      setAllViews(
        await api<Row[]>("/api/cases?includeArchived=1").then((list) =>
          Promise.all(list.map((r) => api<View>(`/api/cases/${r.id}`))),
        ),
      );
    });
  }
  async function draftExchange(
    v: View,
    sku: string,
    payer: "merchant" | "customer",
    quantity: number,
    reason: string,
  ) {
    await act(async () => {
      await api("/api/exchanges", {
        caseId: v.id,
        sku,
        payer,
        quantity,
        reason,
      });
      setAllViews(
        await api<Row[]>("/api/cases?includeArchived=1").then((list) =>
          Promise.all(list.map((r) => api<View>(`/api/cases/${r.id}`))),
        ),
      );
    });
  }
  const report = reports.find((r) => r.id === reportId) || reports[0];
  const baseline =
    report &&
    reports.find(
      (r) =>
        r.id !== report.id &&
        r.mode === report.mode &&
        r.split === report.split &&
        r.model === report.model &&
        r.datasetHash === report.datasetHash,
    );
  return (
    <div className="workspace">
      <aside className="sidebar">
        <Link className="brand" href="/">
          <span className="brand-icon">
            <Package size={22} />
          </span>
          <div>
            售后助手<small>SUPPORT WORKSPACE</small>
          </div>
        </Link>
        <div className="nav-label">工作空间</div>
        <nav>
          {nav.map(([id, label, Icon]) => (
            <button
              key={id}
              className={tab === id ? "nav active" : "nav"}
              onClick={() => {
                setTab(id);
                setError("");
              }}
            >
              <Icon size={18} />
              {label}
              {id === "chat" && <ChevronRight size={15} />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="avatar">服</span>
          <div>
            本地售后工作台<small>多 Agent · 分级人工协作</small>
          </div>
        </div>
      </aside>
      <main>
        <header className="store-header">
          <div className="header-title">
            <Image
              className="header-cup"
              src="/images/coffee-cup.png"
              alt="红棕色条纹咖啡杯插画"
              width={96}
              height={96}
              priority
            />
            <div className="header-copy">
              <strong>用心照顾，每一只杯子</strong>
              <span>{nav.find((n) => n[0] === tab)?.[1]}</span>
            </div>
          </div>
          <span className="pill">模拟业务 · 无真实发货</span>
        </header>
        <div className="page">
          {["requests"].includes(tab) && (
            <ShopDesk
              initialRequestId={requestFocus}
              onOpen={async (id, review) => {
                await load();
                setSelected(id);
                setTab(review ? "approvals" : "chat");
              }}
            />
          )}
          {!["requests"].includes(tab) && (
            <div className="page-heading">
              <div>
                <h1>
                  {tab === "chat"
                    ? "每一次处理，都有据可查"
                    : nav.find((n) => n[0] === tab)?.[1]}
                </h1>
                <p>核对事实，形成方案，再由人工确认执行。</p>
              </div>
              <button onClick={() => setTab("requests")}>
                从售后申请开始处理
              </button>
            </div>
          )}
          {error && (
            <div role="alert" className="error">
              {zhError(error)}
              <button onClick={() => setError("")}>关闭</button>
            </div>
          )}
          {!["requests"].includes(tab) && (
            <div className="metrics">
              <Metric
                label="本会话工单"
                value={String(rows.length)}
                note="数据来自本地数据库"
              />
              <Metric
                label="关联订单"
                value={view?.order.number || "尚未选择"}
                note={
                  view ? scenarioNames[view.scenario] : "从售后申请开始处理"
                }
              />
              <Metric
                label="处理状态"
                value={
                  view?.aftersales?.state === "resolved"
                    ? "已解决"
                    : view?.aftersales?.state === "shipped"
                      ? "已发货 · 待确认收货"
                      : view?.shopOrderId && view?.receipt
                        ? "待发货"
                        : view?.receipt
                          ? "已生成补发凭证"
                          : view?.proposal
                            ? statuses[view.proposal.status]
                            : "等待调查"
                }
                note="审批与模型建议分开记录"
              />
            </div>
          )}
          {tab === "chat" && view?.shopOrderId && (
            <NextAction
              view={view}
              onReview={() => setTab("approvals")}
              onRequest={() => {
                setRequestFocus(view.aftersales?.id ?? "");
                setTab("requests");
              }}
            />
          )}
          {tab === "chat" && (
            <div className="work-grid">
              <section className="panel conversation-list">
                <div className="panel-title">
                  工单会话 <span>{rows.length}</span>
                </div>
                {rows.map((r) => (
                  <div
                    key={r.id}
                    className={
                      "conversation-row " +
                      (selected === r.id ? "selected" : "")
                    }
                  >
                    <button
                      className="case-row"
                      onClick={() => {
                        setView(null);
                        setSelected(r.id);
                      }}
                    >
                      <MessageSquare size={16} />
                      <div>
                        <strong>{scenarioNames[r.scenario]}</strong>
                        <small>{time(r.created_at)}</small>
                      </div>
                    </button>
                    <button
                      className="delete-conversation"
                      aria-label={`删除会话：${scenarioNames[r.scenario]} ${time(r.created_at)}`}
                      title="删除会话"
                      disabled={busy}
                      onClick={() => void removeConversation(r.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
                {!rows.length && (
                  <Empty text="请从售后申请选择一份申请并开始处理" />
                )}
              </section>
              <section className="panel chat-panel">
                {view?.id === selected ? (
                  <Chat
                    key={selected}
                    view={view}
                    refresh={refresh}
                    onError={setError}
                  />
                ) : (
                  <Empty text="这里将展示真实 Agent 的对话与处理结果" />
                )}
              </section>
              <section className="panel evidence-panel">
                <div className="panel-title">
                  处理依据 <span>实时记录</span>
                </div>
                {view ? (
                  <Evidence
                    view={view}
                    runs={runs}
                    selectRun={async (id) => {
                      setDetail(await api<Run>(`/api/runs/${id}`));
                      setTab("runs");
                    }}
                  />
                ) : (
                  <Empty text="尚无工单证据" />
                )}
              </section>
            </div>
          )}
          {tab === "cases" && (
            <section className="panel padded case-details-panel">
              <CasePicker
                rows={rows}
                selected={selected}
                change={setSelected}
              />
              {view && (
                <div
                  className="case-details-scroll"
                  role="region"
                  aria-label="工单详情内容"
                  tabIndex={0}
                >
                  <Evidence
                    view={view}
                    runs={runs}
                    selectRun={async (id) => {
                      setDetail(await api<Run>(`/api/runs/${id}`));
                      setTab("runs");
                    }}
                  />
                  <Resolution
                    key={`${view.id}-${view.proposal?.review_version}`}
                    view={view}
                    busy={busy}
                    decide={decision}
                    information={information}
                    draftExchange={draftExchange}
                  />
                </div>
              )}
            </section>
          )}
          {tab === "approvals" && (
            <section className="panel padded">
              <h2>分级人工协作</h2>
              <p>
                店铺售后统一由老板确认，请选择老板身份并输入主管口令。旧演示场景仍按金额分级；客服
                24 小时未处理自动升级；主管 48
                小时未处理仅提醒。补充材料期间暂停计时，提交后重新计时。
              </p>
              <p className="review-identity">
                当前身份：
                {view?.reviewerRole === "manager"
                  ? "主管"
                  : view?.reviewerRole === "support"
                    ? "客服"
                    : "未解锁审核"}{" "}
                · 身份有效期 1 小时
              </p>
              <p>
                模型只能提出方案。审核口令只提交给身份验证接口，不进入对话。
              </p>
              <form
                className="unlock"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await api("/api/reviewer", { token, role });
                    setToken("");
                    setAllViews(
                      await Promise.all(
                        rows.map((r) => api<View>(`/api/cases/${r.id}`)),
                      ),
                    );
                  });
                }}
              >
                <select
                  aria-label="审核角色"
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value as "support" | "manager");
                    setToken("");
                  }}
                >
                  <option value="support">客服</option>
                  <option value="manager">老板（主管权限）</option>
                </select>
                <input
                  aria-label="审核口令"
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    role === "manager" ? "输入主管口令" : "输入客服口令"
                  }
                />
                <button className="primary" disabled={busy || !selected}>
                  解锁审核身份
                </button>
              </form>
              {allViews
                .filter(
                  (v) => v.proposal || (v.id === selected && v.shopOrderId),
                )
                .map((v) => (
                  <Resolution
                    key={`${v.id}-${v.proposal?.review_version}`}
                    view={v}
                    busy={busy}
                    decide={decision}
                    information={information}
                    draftExchange={draftExchange}
                  />
                ))}
              {!allViews.some(
                (v) => v.proposal || (v.id === selected && v.shopOrderId),
              ) && (
                <Empty text="暂无方案。先在售后会话中完成调查并生成方案。" />
              )}
            </section>
          )}
          {tab === "runs" && (
            <div className="two-columns">
              <section className="panel padded">
                <h2>运行列表</h2>
                {runs.map((r) => (
                  <button
                    className="run-row"
                    key={r.id}
                    onClick={() =>
                      void api<Run>(`/api/runs/${r.id}`)
                        .then(setDetail)
                        .catch((e) => setError(e.message))
                    }
                  >
                    <div>
                      <strong>{r.order_number || "当前工单"}</strong>
                      <small>{time(r.started_at)}</small>
                    </div>
                    <span className="badge">{statuses[r.status]}</span>
                  </button>
                ))}
                {!runs.length && <Empty text="尚无真实执行记录" />}
              </section>
              <section className="panel padded">
                <h2>执行详情</h2>
                {detail ? (
                  <>
                    <div className="run-summary">
                      {statuses[detail.status]} · {detail.step_count} 步 · 输入{" "}
                      {detail.input_tokens} / 输出 {detail.output_tokens} Token
                      <p>
                        {modeLabels[detail.mode as ModeRequest] ?? "历史运行"} ·{" "}
                        {detail.route_reason}
                      </p>
                      <small>多 Agent 用量包含编排者和全部专业 Agent。</small>
                    </div>
                    <Timeline run={detail} />
                  </>
                ) : (
                  <Empty text="选择一次运行，查看工具调用和证据" />
                )}
              </section>
            </div>
          )}
          {tab === "evals" && (
            <section className="panel padded">
              <h2>评测与回归</h2>
              <p>
                报告来自评测命令的实际输出。此页面不会发起付费调用；确定性检查不等同于真实模型质量。
              </p>
              {reports.length ? (
                <>
                  <select
                    aria-label="评测报告"
                    value={report?.id}
                    onChange={(e) => setReportId(e.target.value)}
                  >
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>
                        {time(r.createdAt)} · {r.mode} · {r.split}
                      </option>
                    ))}
                  </select>
                  <p>
                    {report.model} · {report.passed}/{report.total} 通过 ·
                    数据集 {report.datasetHash.slice(0, 12)}
                  </p>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>场景</th>
                          <th>检查</th>
                          <th>耗时 / 用量</th>
                          <th>失败与复核</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.results.map((r) => (
                          <tr key={r.id}>
                            <td>{r.title}</td>
                            <td>
                              {r.measured === false
                                ? "未测"
                                : r.passed
                                  ? "通过"
                                  : "未通过"}
                            </td>
                            <td>
                              {r.latencyMs} ms /{" "}
                              {r.inputTokens + r.outputTokens} Token
                            </td>
                            <td>
                              {r.failures.join("；") || r.review}
                              {r.evidence && (
                                <details>
                                  <summary>执行轨迹与最终状态</summary>
                                  <pre>
                                    {JSON.stringify(
                                      { 轨迹: r.evidence, 状态: r.finalState },
                                      null,
                                      2,
                                    )}
                                  </pre>
                                </details>
                              )}
                              {r.reply && (
                                <details>
                                  <summary>查看回答</summary>
                                  <p>{r.reply}</p>
                                </details>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {baseline ? (
                    <p>
                      同条件基线：{baseline.passed}/{baseline.total} → 本次{" "}
                      {report.passed}/{report.total}；退化场景：
                      {report.results
                        .filter(
                          (r) =>
                            !r.passed &&
                            baseline.results.find((b) => b.id === r.id)?.passed,
                        )
                        .map((r) => r.id)
                        .join("、") || "无"}
                      。
                    </p>
                  ) : (
                    <p>暂无模型、运行模式和数据集一致的对比基线。</p>
                  )}
                </>
              ) : (
                <Empty text="暂无评测报告。解锁审核身份后，运行评测命令生成报告；不会展示预设通过率。" />
              )}
            </section>
          )}
          <footer>
            店铺工单按当前日期核查；旧演示参考日期 {POLICY.referenceDate} · 政策{" "}
            {POLICY.version} · 模型不能审批或真实发货
          </footer>
        </div>
      </main>
    </div>
  );
}
function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="empty">
      <Package size={28} />
      <p>{text}</p>
    </div>
  );
}
function CasePicker({
  rows,
  selected,
  change,
}: {
  rows: Row[];
  selected: string;
  change: (id: string) => void;
}) {
  return (
    <select
      aria-label="选择工单"
      value={selected}
      onChange={(e) => change(e.target.value)}
    >
      {rows.map((r) => (
        <option key={r.id} value={r.id}>
          {scenarioNames[r.scenario]} · {time(r.created_at)}
        </option>
      ))}
    </select>
  );
}
const actorNames: Record<string, string> = {
  support: "客服",
  manager: "主管",
  case_operator: "工单操作员",
};
const reviewEvents: Record<string, string> = {
  proposal_saved: "方案已分流",
  review_info_requested: "要求补充材料",
  review_info_submitted: "材料已提交，恢复审核",
  review_reminded: "审核到期提醒",
  review_escalated: "客服超时，已升级主管",
  review_manager_overdue: "主管审核超时",
  human_approved: "人工批准",
  human_rejected: "人工拒绝",
};
function Resolution({
  view,
  busy,
  decide,
  information,
  draftExchange,
}: {
  view: View;
  busy: boolean;
  decide: (
    v: View,
    a: boolean,
    confirmation?: ExchangeConfirmation,
  ) => Promise<void>;
  draftExchange: (
    v: View,
    sku: string,
    payer: "merchant" | "customer",
    quantity: number,
    reason: string,
  ) => Promise<void>;
  information: (
    v: View,
    action: "request" | "answer",
    text: string,
  ) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [customerConsented, setCustomerConsented] = useState(false);
  const [paymentReceived, setPaymentReceived] = useState(false);
  const [confirmationNote, setConfirmationNote] = useState("");
  const [sku, setSku] = useState("");
  const [payer, setPayer] = useState<"merchant" | "customer">("merchant");
  const [quantity, setQuantity] = useState(view.customerReport?.quantity ?? 1);
  const p = view.proposal;
  const candidate = catalogue.find((p) => p.sku === sku);
  const canApproveExchange =
    !p?.exchange ||
    (customerConsented &&
      !!confirmationNote.trim() &&
      (p.exchange.payer !== "customer" ||
        p.exchange.differenceCents === 0 ||
        paymentReceived));
  const allowed =
    !!p &&
    (view.reviewerRole === "manager" ||
      (view.reviewerRole === "support" && p.assigned_role === "support"));
  const waiting = p?.review_state === "awaiting_info";
  return (
    <div className="resolution">
      <h3>{view.order.number} · 处理方案</h3>
      {p ? (
        <>
          <div className="review-tags">
            <span className="badge">
              {p.status === "pending" && waiting
                ? "等待补充材料"
                : statuses[p.status]}
            </span>
            <span className="badge">{actorNames[p.assigned_role]}审核</span>
            <span className="badge">
              补发金额 ¥{(p.amount_cents / 100).toFixed(2)}
            </span>
          </div>
          <p>
            补发 {p.quantity} 件 · {p.reason}
          </p>
          <p className="review-route">分流依据：{p.route_reason}</p>
          {p.exchange && (
            <div className="review-material">
              <strong>
                换款补发：{p.exchange.name} × {p.quantity}
              </strong>
              <p>
                替代款单价 ¥{(p.exchange.unitPriceCents / 100).toFixed(2)} ·
                总差价 ¥{(p.exchange.differenceCents / 100).toFixed(2)} ·{" "}
                {p.exchange.payer === "merchant"
                  ? "老板承担，顾客无需付款"
                  : p.status === "approved"
                    ? "顾客承担，已由老板人工确认收款"
                    : "顾客承担，批准前须人工确认收款"}
              </p>
              <small>
                不要求寄回破损杯。当前仅记录模拟换款及人工收款确认，不调用支付接口。
              </small>
              {p.status === "pending" && (
                <div className="exchange-confirmation">
                  <label>
                    <input
                      type="checkbox"
                      checked={customerConsented}
                      onChange={(e) => setCustomerConsented(e.target.checked)}
                    />
                    已核实顾客同意此商品、数量及差价安排
                  </label>
                  {p.exchange.payer === "customer" &&
                    p.exchange.differenceCents > 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={paymentReceived}
                          onChange={(e) => setPaymentReceived(e.target.checked)}
                        />
                        已实际收到顾客差价（人工登记）
                      </label>
                    )}
                  <label>
                    换款确认说明
                    <textarea
                      value={confirmationNote}
                      maxLength={1000}
                      onChange={(e) => setConfirmationNote(e.target.value)}
                      placeholder="记录顾客同意的依据；如需收款，记录核实的收款凭据"
                    />
                  </label>
                </div>
              )}
            </div>
          )}
          {p.status === "pending" && (
            <>
              <p>
                {waiting
                  ? "审核计时已暂停，提交材料后重新计时。"
                  : p.deadline_at
                    ? `审核截止：${time(p.deadline_at)}`
                    : "等待审核"}
              </p>
              {p.overdue_at ? (
                <p role="status" className="review-notice">
                  主管审核已超时，请及时处理。系统保留待审，不会自动批准或拒绝。
                </p>
              ) : p.reminded_at ? (
                <p role="status" className="review-notice">
                  审核即将到期，请及时处理。
                </p>
              ) : null}
              <div className="actions">
                <button
                  className="primary"
                  disabled={busy || !allowed || waiting || !canApproveExchange}
                  onClick={() =>
                    void decide(
                      view,
                      true,
                      p.exchange
                        ? {
                            customerConsented,
                            paymentReceived,
                            note: confirmationNote,
                          }
                        : undefined,
                    )
                  }
                >
                  批准方案
                </button>
                <button
                  disabled={busy || !allowed || waiting}
                  onClick={() => void decide(view, false)}
                >
                  拒绝方案
                </button>
                {!allowed && (
                  <small>
                    {view.reviewerRole === "support"
                      ? "此方案须由主管审核"
                      : "请在审批中心解锁审核身份"}
                  </small>
                )}
              </div>
            </>
          )}
          {p.info_question && (
            <div className="review-material">
              <strong>需补充的材料</strong>
              <p>{p.info_question}</p>
              {p.info_answer && (
                <>
                  <strong>已提交的说明</strong>
                  <p>{p.info_answer}</p>
                </>
              )}
            </div>
          )}
          {p.status === "pending" && (waiting || allowed) && (
            <form
              className="review-form"
              onSubmit={(e) => {
                e.preventDefault();
                void information(view, waiting ? "answer" : "request", text);
              }}
            >
              <label htmlFor={`material-${p.id}`}>
                {waiting ? "补充材料说明" : "补充材料要求"}
              </label>
              <textarea
                id={`material-${p.id}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={2000}
                placeholder={
                  waiting
                    ? "填写核实后的说明。原始方案数量保持不变。"
                    : "例如：请确认破损数量，并补充收货时的情况。"
                }
              />
              <button disabled={busy || !text.trim()}>
                {waiting ? "提交材料并恢复审核" : "要求补充材料"}
              </button>
            </form>
          )}
        </>
      ) : (
        <>
          <p>尚未提交方案</p>
          {view.shopOrderId &&
            !["resolved", "closed", "shipped"].includes(
              view.aftersales?.state ?? "",
            ) &&
            !["status", "consultation"].includes(
              view.aftersales?.request_kind ?? "",
            ) && (
              <form
                className="review-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void draftExchange(view, sku, payer, quantity, text);
                }}
              >
                <h4>选择替代商品并生成换款方案</h4>
                <p>
                  可由助手生成，也可在这里直接选择。生成方案不代表已批准、已收款或已发货。
                </p>
                <label>
                  替代商品
                  <select
                    required
                    aria-label="替代商品"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                  >
                    <option value="">请选择替代商品</option>
                    {catalogue
                      .filter(
                        (p) =>
                          p.sku !== view.order.sku &&
                          p.priceCents >= view.order.unitPriceCents,
                      )
                      .map((p) => (
                        <option key={p.sku} value={p.sku}>
                          {p.name} · ¥{(p.priceCents / 100).toFixed(2)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  换款数量
                  <input
                    type="number"
                    min={1}
                    max={view.customerReport?.quantity ?? view.order.purchased}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                  />
                </label>
                <label>
                  差价承担方
                  <select
                    value={payer}
                    onChange={(e) =>
                      setPayer(e.target.value as "merchant" | "customer")
                    }
                  >
                    <option value="merchant">老板承担，顾客无需付款</option>
                    <option value="customer">顾客承担，需确认已收款</option>
                  </select>
                </label>
                {candidate && (
                  <p>
                    总差价：¥
                    {(
                      ((candidate.priceCents - view.order.unitPriceCents) *
                        quantity) /
                      100
                    ).toFixed(2)}
                    （模拟）。保存时会重新核查库存和政策。
                  </p>
                )}
                <label>
                  换款说明
                  <textarea
                    required
                    maxLength={500}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="例如：顾客杯子破损，原款缺货，选择奶油白陶瓷杯"
                  />
                </label>
                <button
                  disabled={
                    busy || view.running || view.reviewerRole !== "manager"
                  }
                >
                  生成换款待审方案
                </button>
                {view.reviewerRole !== "manager" && (
                  <small>请先在老板确认页面解锁老板身份。</small>
                )}
              </form>
            )}
        </>
      )}
      {view.receipt && (
        <div className="success">
          {view.shopOrderId
            ? "老板已确认补发，请在售后申请的进度详情登记发货。补发凭证："
            : "已生成模拟补发凭证："}
          {view.receipt.id}，数量 {view.receipt.quantity}
          。未真实发货。
        </div>
      )}
      {p && (
        <details className="review-history" open>
          <summary>协作历史</summary>
          <ol>
            {view.events
              .filter((e) => reviewEvents[e.kind])
              .map((e) => (
                <li key={e.id}>
                  <strong>{reviewEvents[e.kind]}</strong>
                  <small>
                    {time(e.created_at)} ·{" "}
                    {actorNames[e.detail.actor || ""] || "系统"}
                  </small>
                  {(e.detail.text || e.detail.reason || e.detail.message) && (
                    <p>
                      {e.detail.text || e.detail.reason || e.detail.message}
                    </p>
                  )}
                </li>
              ))}
          </ol>
        </details>
      )}
    </div>
  );
}
function Evidence({
  view,
  runs,
  selectRun,
}: {
  view: View;
  runs: Run[];
  selectRun: (id: string) => void;
}) {
  const stock = view.events.filter((e) => e.kind === "stock_checked").at(-1);
  return (
    <div className="evidence">
      <article>
        <span className="eyebrow">订单数据库</span>
        <h3>{view.order.number}</h3>
        <p>
          {view.order.item === "Everyday ceramic mug"
            ? "日用陶瓷杯"
            : view.order.item}{" "}
          · 购买 {view.order.purchased} 件
        </p>
        <small>送达日期：{view.order.delivered}</small>
      </article>
      <article>
        <span className="eyebrow">客户已提供的信息</span>
        <h3>
          {view.customerReport
            ? view.customerReport.description
            : view.scenario === "missing"
              ? "破损物品与数量待补充"
              : "1 个陶瓷杯破损"}
        </h3>
        <small>来源：工单客户报告，不推测缺失事实</small>
      </article>
      <article>
        <span className="eyebrow">售后政策 · {POLICY.version}</span>
        <h3>{POLICY.windowDays} 天内可申请破损补发</h3>
        <small>数量不超过购买数量，库存充足，并经人工审核。</small>
      </article>
      <article>
        <span className="eyebrow">库存数据库 · 当前快照</span>
        <h3>{view.stock} 件可用</h3>
        <small>
          {stock
            ? `最近工具查询：${time(stock.created_at)}`
            : "Agent 尚未调用库存查询工具"}
        </small>
      </article>
      <article>
        <span className="eyebrow">业务记录</span>
        <h3>
          {view.receipt
            ? "已生成模拟补发凭证"
            : view.proposal
              ? statuses[view.proposal.status]
              : "未提交处理方案"}
        </h3>
        <small>仅数据库凭证代表已执行模拟补发。</small>
      </article>
      {runs[0] && <LiveTimeline id={runs[0].id} />}
      <button
        onClick={() => runs[0] && selectRun(runs[0].id)}
        disabled={!runs[0]}
      >
        查看完整执行记录 <ChevronRight size={14} />
      </button>
    </div>
  );
}
function LiveTimeline({ id }: { id: string }) {
  const [run, setRun] = useState<Run | null>(null);
  useEffect(() => {
    const load = () =>
      void api<Run>(`/api/runs/${id}`)
        .then(setRun)
        .catch(() => {});
    load();
    const t = setInterval(load, 1200);
    return () => clearInterval(t);
  }, [id]);
  return run ? <Timeline run={run} /> : null;
}
function Timeline({ run }: { run: Run }) {
  const events = run.events || [];
  return (
    <div className="timeline">
      {events
        .filter(
          (e) =>
            e.kind !== "tool_started" ||
            !events.some(
              (x) =>
                x.detail.callId === e.detail.callId &&
                x.kind !== "tool_started",
            ),
        )
        .map((e) => (
          <div className="step" key={e.id}>
            <span
              className={
                "dot " +
                (e.kind.includes("failed") || e.kind === "tool_blocked"
                  ? "bad"
                  : "")
              }
            >
              {e.kind === "tool_started" ? (
                <Clock3 size={13} />
              ) : (
                <CheckCircle2 size={13} />
              )}
            </span>
            <div>
              <strong>
                {e.detail.tool
                  ? tools[e.detail.tool] || e.detail.tool
                  : {
                      run_started: "开始处理",
                      run_completed: "本轮处理完成",
                      run_failed: "执行失败",
                      run_interrupted: "执行中断",
                      agent_step: "模型步骤完成",
                      orchestration_selected: "选择协作方式",
                      specialist_started: "专家开始处理",
                      specialist_completed: "专家完成核查",
                      specialist_failed: "专家执行失败",
                    }[e.kind] || e.kind}
              </strong>
              <small>
                {time(e.created_at)}{" "}
                {e.detail.agent &&
                  `· ${agentLabels[e.detail.agent as keyof typeof agentLabels] || e.detail.agent} `}
                {e.detail.durationMs !== undefined &&
                  `· ${e.detail.durationMs} ms`}{" "}
                {e.kind === "tool_blocked" && "· 业务规则阻止"}
              </small>
              {e.detail.error && (
                <p className="error-text">{zhError(e.detail.error)}</p>
              )}
              {e.detail.mode && (
                <p>
                  {modeLabels[e.detail.mode as ModeRequest] ?? "历史运行"} ·{" "}
                  {e.detail.reason}
                </p>
              )}
              {e.detail.text && (
                <p className="expert-report">{e.detail.text}</p>
              )}
              {e.detail.tool && (
                <details>
                  <summary>查看调用证据</summary>
                  <pre>
                    {JSON.stringify(
                      { 输入: e.detail.input, 输出: e.detail.output },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}
            </div>
          </div>
        ))}
    </div>
  );
}
function StoredToolReport({
  message,
  active,
}: {
  message: UIMessage;
  active: boolean;
}) {
  if (active || message.parts.some((p) => p.type === "text" && p.text.trim()))
    return null;
  const reports = message.parts
    .flatMap((p) => {
      if (
        !isToolUIPart(p) ||
        p.state !== "output-available" ||
        !p.output ||
        typeof p.output !== "object"
      )
        return [];
      const output = p.output as {
        reports?: { agent?: string; text?: string }[];
        agent?: string;
        text?: string;
      };
      return Array.isArray(output.reports)
        ? output.reports
        : output.text
          ? [output]
          : [];
    })
    .filter((r) => typeof r.text === "string" && r.text.trim());
  return (
    <div className="assistant-markdown">
      <p>
        {reports.length
          ? "本轮未生成最终文字总结，以下为已返回的专家报告。"
          : "本轮没有生成文字结论，可能已中断或执行失败。请查看运行记录；如已选定替代款，也可直接点击上方“选择替代商品并生成方案”。"}
      </p>
      {reports.map((r, i) => (
        <details key={i} open>
          <summary>
            {agentLabels[r.agent as keyof typeof agentLabels] ?? "专业"}专家报告
          </summary>
          <Streamdown>{r.text!.slice(0, 6000)}</Streamdown>
        </details>
      ))}
    </div>
  );
}

function Chat({
  view,
  refresh,
  onError,
}: {
  view: View;
  refresh: () => Promise<void>;
  onError: (s: string) => void;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<ModeRequest>("auto");
  const { messages, sendMessage, status } = useChat({
    id: view.id,
    transport: new DefaultChatTransport({ api: "/api/chat" }),
    messages: view.messages,
    onFinish: () => {
      void refresh();
    },
    onError: (e) => onError(e.message),
  });
  const loading = status === "submitted" || status === "streaming";
  const recentEvents = view.events.slice(
    view.events.findLastIndex((e) => e.kind === "run_started") + 1,
  );
  const latestExpert = recentEvents.findLast(
    (e) =>
      e.kind === "specialist_started" ||
      e.kind === "specialist_completed" ||
      e.kind === "specialist_failed",
  );
  const progressText =
    latestExpert?.kind === "specialist_started"
      ? "正在等待" +
        (agentLabels[latestExpert.detail.agent as keyof typeof agentLabels] ??
          "专业") +
        "专家核查"
      : "正在生成处理结论";
  const send = (message: string) =>
    sendMessage({ text: message }, { body: { mode } });
  const suggestions =
    messages
      .filter((m) => m.role === "assistant")
      .at(-1)
      ?.parts.flatMap((p) => {
        if (
          !isToolUIPart(p) ||
          p.type !== "tool-suggestReplies" ||
          p.state !== "output-available" ||
          typeof p.output !== "object" ||
          p.output === null
        )
          return [];
        const replies = (p.output as { replies?: unknown }).replies;
        return Array.isArray(replies)
          ? replies
              .filter((r): r is string => typeof r === "string")
              .slice(0, 3)
          : [];
      }) || [];
  return (
    <>
      <div className="panel-title">
        <span>
          <span className="online" /> {view.order.number}
        </span>
        <span>{loading ? "正在核查…" : "售后处理助手"}</span>
      </div>
      <div className="agent-controls">
        <label htmlFor="orchestration-mode">处理方式</label>
        <select
          id="orchestration-mode"
          aria-label="处理方式"
          value={mode}
          disabled={loading}
          onChange={(e) => setMode(e.target.value as ModeRequest)}
        >
          {Object.entries(modeLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <small>
          {mode === "group-chat"
            ? "库存与商品专家依次讨论，只提供建议，不提交方案。"
            : mode === "workflow"
              ? "固定执行：库存履约核查 → 订单管理 → 汇总。"
              : "支持订单处理、仓库与配送查询、缺货替代商品比较。"}
        </small>
      </div>
      <div className="scenario-actions">
        {[
          ["库存配送", "请核查原商品补发 1 件的两仓库存和模拟配送方案。"],
          ["补货计划", "请查询原商品的演示补货计划，不要提交补发。"],
          [
            "替代商品",
            "请找 100 元以内、有库存的替代杯子，并比较材质、容量和价格。只提供建议。",
          ],
          [
            "多方会商",
            "请会商缺货时的替代方案，结合库存约束比较原商品与备选商品，仅提供建议。",
          ],
        ].map(([label, prompt]) => (
          <button
            key={label}
            disabled={loading}
            onClick={() => void send(prompt)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="messages">
        {messages.length === 0 && (
          <div className="welcome">
            <span className="welcome-icon">
              <ShieldCheck size={30} />
            </span>
            <h2>先核查，再处理</h2>
            <p>
              我会查阅订单、售后政策和库存，
              <br />
              提出有依据的处理方案。无需重复填写订单或顾客诉求。
            </p>
            <button
              onClick={() =>
                void send(
                  view.shopOrderId
                    ? "请核查这份售后申请，并提出合适的处理方案。"
                    : prompts[view.scenario],
                )
              }
            >
              {view.shopOrderId ? "开始核查申请" : prompts[view.scenario]}{" "}
              <ChevronRight size={14} />
            </button>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={"message " + m.role}>
            <span className="message-role">
              {m.role === "user" ? "老板" : "售后助手"}
            </span>
            {m.parts.map((p, i) =>
              p.type === "text" ? (
                m.role === "assistant" ? (
                  <div className="assistant-markdown" key={i}>
                    <Streamdown>{p.text}</Streamdown>
                  </div>
                ) : (
                  <p key={i}>{p.text}</p>
                )
              ) : isToolUIPart(p) ? (
                <div className="tool-chip" key={i}>
                  <Activity size={13} />
                  {toolCallLabel(
                    p.type === "dynamic-tool"
                      ? p.toolName
                      : p.type.replace("tool-", ""),
                    p.input,
                  )}{" "}
                  ·{" "}
                  {p.state === "output-available"
                    ? "已返回"
                    : p.state === "output-error"
                      ? "执行失败"
                      : p.state === "output-denied"
                        ? "已拒绝"
                        : loading && m.id === messages.at(-1)?.id
                          ? "处理中"
                          : "未完成"}
                </div>
              ) : null,
            )}
            {m.role === "assistant" && (
              <StoredToolReport
                message={m}
                active={loading && m.id === messages.at(-1)?.id}
              />
            )}
          </div>
        ))}
        {loading && (
          <p className="loading" role="status">
            {progressText}，本轮最长约 90
            秒。请勿重复发送；结束后会显示结论或失败说明。
          </p>
        )}
      </div>
      {suggestions.length > 0 && (
        <div className="suggestions">
          {suggestions.map((s, i) => (
            <button key={i} disabled={loading} onClick={() => void send(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || loading) return;
          void send(text.trim());
          setText("");
        }}
      >
        <textarea
          aria-label="售后消息"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="描述问题，或继续询问处理依据…"
          maxLength={2000}
        />
        <button
          className="primary send"
          aria-label="发送消息"
          disabled={loading || !text.trim()}
        >
          <ArrowUp size={18} />
        </button>
      </form>
      <div className="chat-note">AI 提出建议，人工确认执行。不会自动发货。</div>
    </>
  );
}

function NextAction({
  view,
  onReview,
  onRequest,
}: {
  view: View;
  onReview: () => void;
  onRequest: () => void;
}) {
  const state = view.aftersales?.state;
  let title = "下一步：开始核查申请",
    detail =
      "订单和顾客诉求已带入。点击下方“开始核查申请”，助手才会运行；无需输入指令。",
    action = "",
    target = onRequest;
  if (state === "resolved" || state === "closed") {
    title = state === "resolved" ? "这份申请已解决" : "这份申请已关闭";
    detail = "处理记录已保存，无需重复核查或补发。";
    action = "查看申请记录";
  } else if (state === "shipped") {
    title = "已登记发货，等待顾客收货";
    detail = "顾客确认收到且问题解决后，在申请详情填写说明并标记已解决。";
    action = "去更新申请进度";
  } else if (view.proposal?.status === "approved") {
    title = "老板已确认方案，下一步安排补发";
    detail =
      "请实际安排发货，再到申请详情登记快递公司和运单号。批准方案不代表已经发货。";
    action = "去登记发货";
  } else if (view.proposal?.review_state === "awaiting_info") {
    title = "还需补充材料";
    detail =
      view.proposal.info_question ?? "请查看需要补充的信息，提交后再确认方案。";
    action = "去补充材料";
    target = onReview;
  } else if (state === "waiting_customer" && !view.proposal?.exchange) {
    title = "等待顾客回复";
    detail = "请联系顾客，收到回复后到申请详情保存回复并恢复处理。";
    action = "去记录顾客回复";
  } else if (view.proposal?.status === "pending") {
    title = `已提出方案：补发 ${view.proposal.quantity} 件，等待你确认`;
    detail =
      "助手已完成方案准备，还没有发货。点击下方查看方案，解锁老板身份后批准或拒绝；不用再发聊天消息表示同意。";
    action = "查看并确认方案";
    target = onReview;
  } else if (view.proposal?.status === "rejected") {
    title = "方案已拒绝，请跟进顾客";
    detail = "当前不会执行补发。请与顾客沟通，记录结果后标记已解决或关闭申请。";
    action = "去跟进申请";
  } else if (view.running) {
    title = "助手正在核查申请";
    detail = "请等待本轮完成，不要重复发送。完成后这里会提示下一步。";
  } else if (
    ["consultation", "status"].includes(view.aftersales?.request_kind ?? "") &&
    view.messages.some((m) => m.role === "assistant")
  ) {
    title = "这是一份查询咨询申请，无需补发审批";
    detail =
      "核对助手回复后与顾客沟通；顾客确认问题解决后，在申请详情记录结果并标记已解决。";
    action = "去记录处理结果";
  } else if (view.messages.some((m) => m.role === "assistant")) {
    title = "尚未保存可确认的补发方案";
    detail =
      "查看下方回复中的待确认问题。缺少信息时先联系顾客；只有实际保存方案后，才会出现确认入口。";
    action = "选择替代商品或查看处理方案";
    target = onReview;
  }
  const terminal = state === "resolved" || state === "closed";
  const approved = view.proposal?.status === "approved" || !!view.receipt;
  const consultation = ["consultation", "status"].includes(
    view.aftersales?.request_kind ?? "",
  );
  const rejected = view.proposal?.status === "rejected";
  const shortPath = consultation || rejected || (terminal && !approved);
  const labels = shortPath
    ? [
        "收到申请",
        "核查与沟通",
        terminal ? (state === "closed" ? "已关闭" : "已解决") : "记录处理结果",
      ]
    : [
        "收到申请",
        "Agent 核查",
        "老板确认",
        "登记发货",
        terminal ? "已解决" : "确认收货",
      ];
  let current = terminal
    ? labels.length - 1
    : shortPath
      ? rejected || view.messages.some((m) => m.role === "assistant")
        ? 2
        : 1
      : state === "shipped"
        ? 4
        : approved
          ? 3
          : view.proposal?.status === "pending"
            ? 2
            : 1;
  if (!terminal && state === "waiting_customer" && !view.proposal?.exchange)
    current = 1;
  if (!terminal && state === "waiting_customer") labels[1] = "等待顾客回复";
  else if (!terminal && view.proposal?.review_state === "awaiting_info")
    labels[current] = "补充审核材料";
  const goToStep = (index: number) => {
    if (index === 1)
      document
        .querySelector(".chat-panel")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    else if (!shortPath && index === 2) onReview();
    else onRequest();
  };
  return (
    <section className="next-action" aria-label="当前结果与下一步">
      <nav className="case-progress" aria-label="工单处理进度">
        <ol>
          {labels.map((label, index) => {
            const done = index < current || terminal;
            const active = index === current;
            return (
              <li
                key={index}
                className={done ? "complete" : active ? "current" : "upcoming"}
              >
                <button
                  type="button"
                  disabled={index > current}
                  aria-current={active ? "step" : undefined}
                  onClick={() => goToStep(index)}
                >
                  <span className="step-dot">
                    {done ? <CheckCircle2 size={18} /> : index + 1}
                  </span>
                  <strong>{label}</strong>
                  <small>
                    {active
                      ? terminal
                        ? "已结束"
                        : "当前步骤"
                      : done
                        ? "已完成"
                        : "待处理"}
                  </small>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      {!view.proposal && !terminal && !consultation && (
        <button onClick={onReview}>选择替代商品并生成方案</button>
      )}
      <div className="next-action-summary">
        <div>
          <h3>{title}</h3>
          <p>{detail}</p>
        </div>
        {action && (
          <button className="primary" onClick={target}>
            {action}
          </button>
        )}
      </div>
    </section>
  );
}
