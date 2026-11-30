"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { IdentityView } from "../../src/domain/user";
import { ArrowRight, FileText, FolderOpen, Layers3, LoaderCircle, MessageSquare, Sparkles } from "lucide-react";
import { Button } from "../components/button";
import { ConnectionGate } from "../components/connection-gate";
import { settingsInput, settingsLabel } from "../workspace/settings-page";
import { ErrorToast } from "../workspace/conversation/error-toast";

const IdentityContext = createContext<IdentityView | null>(null);
export function useIdentity() { return useContext(IdentityContext); }
const AuthActionsContext = createContext<{ logout: () => Promise<void>; loggingOut: boolean } | null>(null);
export function useAuthActions() { return useContext(AuthActionsContext); }

function notifyAuthChanged(channel: BroadcastChannel | null) {
  try {
    if (channel) { channel.postMessage("auth-changed"); return; }
  } catch { /* Fall back to the same-origin storage event. */ }
  try { localStorage.setItem("user_auth_event_v1", Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")); } catch { /* The current page still completes the explicit action. */ }
}

function locked<T>(action: () => Promise<T>) {
  const locks = navigator.locks;
  return locks ? locks.request("user-auth-v1", action) : action();
}
async function clientId() {
  const key = "user_client_id_v1";
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const value = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  localStorage.setItem(key, value);
  return value;
}

export function LoginGate({ children }: { children: React.ReactNode }) {
  const [identity, setIdentity] = useState<IdentityView | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const submitting = useRef(false);
  const authChannel = useRef<BroadcastChannel | null>(null);
  async function refresh() {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message ?? "无法读取登录状态");
    setIdentity(payload.data);
  }
  useEffect(() => {
    const logoutPending = new URLSearchParams(window.location.search).get("logout") === "pending";
    refresh().then(() => {
      if (logoutPending) setError("已退出，后台任务仍在收尾");
    }).catch(reason => setError(reason instanceof Error ? reason.message : "无法读取登录状态"));
  }, []);
  useEffect(() => {
    if (!identity?.guestMode) return;
    const reload = () => window.location.replace("/login");
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("user-auth-v1");
        authChannel.current = channel;
        channel.onmessage = event => { if (event.data === "auth-changed") reload(); };
        return () => { authChannel.current = null; channel.close(); };
      }
    } catch { /* Use the storage fallback when the channel is unavailable. */ }
    const onStorage = (event: StorageEvent) => { if (event.key === "user_auth_event_v1" && event.newValue) reload(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [identity?.guestMode]);
  async function retry() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try { await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "无法读取登录状态"); }
    finally { submitting.current = false; setBusy(false); }
  }
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await locked(async () => {
        const response = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, password, ...(name === "admin" ? {} : { clientId: await clientId() }) }) });
        const payload = await response.json();
        if (!response.ok) {
          setError(payload.error?.code === "GUEST_ALREADY_ONLINE"
            ? "原登录正在下线，请稍后重新登录"
            : payload.error?.message ?? "登录失败");
          return;
        }
        setPassword("");
        await refresh();
        notifyAuthChanged(authChannel.current);
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "暂时无法登录，请检查网络后重试");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function logout() {
    if (submitting.current || !identity?.guestMode || !identity.authenticated) return;
    submitting.current = true; setLoggingOut(true); setError("");
    try {
      await locked(async () => {
        const response = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
        const payload = await response.json();
        const pending = payload.error?.code === "USER_LOGOUT_PENDING" || payload.error?.code === "USER_LOGOUT_FAILED";
        if (!response.ok && !pending) throw new Error(payload.error?.message ?? "退出失败，请重试");
        setPassword("");
        notifyAuthChanged(authChannel.current);
        window.location.replace(pending ? "/login?logout=pending" : "/login");
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "暂时无法退出，请检查网络后重试");
      submitting.current = false; setLoggingOut(false);
    }
  }
  if (!identity) return (
    <main className="grid h-dvh place-items-center bg-white px-5 text-sm text-slate-600" aria-busy={busy || !error}>
      {error ? (
        <div className="flex flex-col items-center gap-3">
          <p role="alert">{error}</p>
          <Button type="button" onClick={() => void retry()}>重新加载</Button>
        </div>
      ) : (
        <div role="status" className="flex items-center gap-2">
          <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden="true" />
          <span>正在加载工作空间…</span>
        </div>
      )}
    </main>
  );
  if (identity.authenticated) return <IdentityContext.Provider value={identity}><AuthActionsContext.Provider value={{ logout, loggingOut }}><ConnectionGate>{children}<ErrorToast message={error} onDismiss={() => setError("")} /></ConnectionGate></AuthActionsContext.Provider></IdentityContext.Provider>;
  return (
    <main className="relative isolate flex h-dvh items-start justify-center overflow-y-auto overflow-x-hidden bg-slate-100/80 px-5 py-10 text-slate-800 sm:px-8 lg:py-16">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute -left-40 -top-48 size-[620px] rounded-full bg-emerald-100/45 blur-3xl" />
        <div className="absolute -bottom-64 -right-48 size-[680px] rounded-full bg-slate-200/60 blur-3xl" />
      </div>
      <ErrorToast message={error} onDismiss={() => setError("")} />
      <div className="my-auto grid w-full max-w-5xl shrink-0 items-center gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-20">
        <section aria-labelledby="welcome-title" className="min-w-0">
          <div className="mb-8 flex items-center gap-3 lg:mb-12">
            <span className="flex size-10 items-center justify-center rounded-xl border border-emerald-200/70 bg-emerald-50 text-emerald-700"><Layers3 size={20} aria-hidden="true" /></span>
            <span className="text-sm font-medium tracking-wide text-slate-700">智能工作空间</span>
          </div>
          <p className="mb-3 text-xs font-medium tracking-[0.18em] text-emerald-700">从想法，到成果</p>
          <h1 id="welcome-title" className="text-3xl font-semibold leading-tight tracking-tight text-slate-800 sm:text-4xl sm:leading-tight">让每一次对话，<br />接续你的工作。</h1>
          <p className="mt-5 max-w-sm text-sm leading-7 text-slate-500">连接项目与工作区，和助手一起梳理思路、探索文件、完成文档，让工作在熟悉的上下文中继续。</p>
          <div aria-hidden="true" className="mt-9 hidden max-w-sm rounded-2xl border border-white/80 bg-white/55 p-5 sm:block">
            <div className="flex items-center gap-2 border-b border-slate-200/70 pb-4 text-xs text-slate-500"><FolderOpen size={15} className="text-emerald-700" />项目与工作区<span className="ml-auto flex gap-1"><span className="size-1 rounded-full bg-slate-300" /><span className="size-1 rounded-full bg-slate-300" /><span className="size-1 rounded-full bg-slate-300" /></span></div>
            <div className="mt-4 flex items-start gap-3"><span className="mt-0.5 rounded-lg bg-emerald-50 p-2 text-emerald-700"><MessageSquare size={16} /></span><div><p className="text-xs font-medium text-slate-700">在对话中推进工作</p><p className="mt-1 text-xs leading-5 text-slate-400">保留上下文，随时接续思考</p></div></div>
            <div className="mt-4 flex items-start gap-3"><span className="mt-0.5 rounded-lg bg-slate-100 p-2 text-slate-500"><FileText size={16} /></span><div><p className="text-xs font-medium text-slate-700">把思路整理成文档</p><p className="mt-1 text-xs leading-5 text-slate-400">围绕项目材料，形成可交付的成果</p></div></div>
          </div>
        </section>
        <section aria-labelledby="login-title" className="min-w-0 rounded-3xl border border-slate-200/80 bg-white/90 p-6 shadow-[0_16px_64px_-32px_rgba(15,23,42,0.2)] sm:p-9">
          <span className="mb-6 inline-flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Sparkles size={20} aria-hidden="true" /></span>
          <h2 id="login-title" className="text-2xl font-semibold tracking-tight text-slate-800">欢迎回来</h2>
          <p className="mt-2 text-xs leading-6 text-slate-500">登录你的账号，继续项目与对话。同一时间仅允许一位访客在线，再次登录会使原登录下线。</p>
          <form onSubmit={login} className="mt-8" aria-busy={busy}>
            <div className="space-y-5">
              <div className="space-y-2"><label htmlFor="login-name" className={settingsLabel}>账号</label><input id="login-name" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={name} disabled={busy} onChange={event => setName(event.target.value)} placeholder="请输入账号名称" className={settingsInput} /></div>
              <div className="space-y-2"><label htmlFor="login-password" className={settingsLabel}>密码</label><input id="login-password" name="password" autoComplete="current-password" type="password" required value={password} disabled={busy} onChange={event => setPassword(event.target.value)} placeholder="请输入登录密码" className={settingsInput} /></div>
            </div>
            <div className="mt-6 grid [&>.app-button]:w-full!">
              <Button variant="primary" type="submit" disabled={busy || !name || !password}>{busy ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : null}{busy ? "正在登录…" : "登录工作空间"}{!busy && <ArrowRight aria-hidden="true" />}</Button>
            </div>
            <p role="status" aria-live="polite" className="mt-3 min-h-5 text-center text-xs leading-5 text-slate-400">{busy ? "正在验证账号，请稍候" : "使用管理员为你创建的账号登录"}</p>
          </form>
          <footer className="mt-6 border-t border-slate-100 pt-5 text-xs leading-6 text-slate-400">需要账号或忘记密码？请联系管理员。</footer>
        </section>
      </div>
    </main>
  );
}
