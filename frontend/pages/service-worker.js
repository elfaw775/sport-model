import {handleCases} from "./cases.js";

const site = new URL(self.registration.scope);
const sessionKey = new URL("session", site);
const guest = {username:"local-guest", display_name:"本机演示访客（非临床）", browser_guest:true};
const team = {wangyiyi:"王一伊", zhushijia:"朱诗嘉", alimire:"阿里米热", liqihang:"李其杭"};
let sampleLibrary;

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

function error(message, status) {
  return Response.json({detail:message}, {status});
}

async function samples(route) {
  sampleLibrary ??= fetch(new URL("samples/catalog.json", site)).then(async response => {
    if (!response.ok) throw new Error("无法读取样片目录。");
    return response.json();
  }).catch(reason => { sampleLibrary = undefined; throw reason; });
  const {catalog, aliases} = await sampleLibrary;
  const urlFor = file => new URL("api/demo-images/" + file, site).pathname;
  if (route === "/api/demo-images") {
    return Response.json(catalog.map(item => ({...item, url:urlFor(item.filename)})));
  }
  const name = decodeURIComponent(route.slice("/api/demo-images/".length));
  const file = Object.hasOwn(aliases, name) ? aliases[name] : name;
  if (!catalog.some(item => item.filename === file)) return error("样片不存在。", 404);
  const response = await fetch(new URL("samples/" + file, site));
  if (!response.ok) return error("无法载入所选样片。", response.status);
  return new Response(response.body, {headers:{"Content-Type":response.headers.get("Content-Type"),
    "Content-Location":urlFor(file)}});
}

async function inference(clientId, blob, key, progress) {
  const client = await self.clients.get(clientId);
  if (!client) throw new Error("请在打开的病例页面启动分析。");
  const channel = new MessageChannel();
  let timeout;
  return new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error("模型响应超时，请检查网络连接并重试。")), 240000);
    channel.port1.onmessageerror = () => reject(new Error("无法读取分析结果，请重试。"));
    channel.port1.onmessage = ({data}) => {
      if (data?.error) reject(new Error(data.error));
      else resolve(data?.result);
    };
    client.postMessage({type:"analyze-film", blob, key, progress}, [channel.port2]);
  }).finally(() => {
    clearTimeout(timeout);
    channel.port1.close();
    channel.port2.close();
  });
}

async function dispatch(request, route, clientId) {
  const method = request.method;
  if (route === "/api/login-options" && method === "GET") return Response.json(team);
  const session = await caches.open("equivision-demo-session" + site.pathname);
  const currentSession = async () => {
    const saved = await (await session.match(sessionKey))?.json();
    return saved && saved.expires > Date.now() ? saved : null;
  };
  const saveSession = async user => {
    await session.put(sessionKey, Response.json({user, id:crypto.randomUUID(), expires:Date.now()+8*3600000}));
    return Response.json(user);
  };
  const guard = (saved, identity) => saved && saved.user.username === identity.user.username &&
    (saved.id ?? saved.expires) === (identity.id ?? identity.expires);
  if (route === "/api/demo-entry" && method === "POST") {
    if (await currentSession()) return error("请先退出当前工作区，再进入本机演示。",409);
    return saveSession(guest);
  }
  if (route === "/api/login" && method === "POST") {
    const {username, password} = await request.json();
    if (!Object.hasOwn(team, username) || password !== username + "sportsHorse") return error("账号或密码不正确",401);
    const user = {username, display_name:team[username]};
    return saveSession(user);
  }
  const saved = await currentSession();
  const workspace = request.headers.get("X-Equivision-Workspace");
  if (workspace !== null && saved && workspace !== saved.user.username) return error("本机工作区已切换，请刷新后重试。",409);
  if (route === "/api/logout" && method === "POST") {
    await session.delete(sessionKey);
    return new Response(null,{status:204});
  }
  if (!saved) return error("请先登录工作台",401);
  if (route === "/api/me" && method === "GET") return Response.json(saved.user);
  if (method === "GET" && (route === "/api/demo-images" || route.startsWith("/api/demo-images/"))) return samples(route);
  return handleCases(request, route, saved.user, (blob, key, progress) => inference(clientId, blob, key, progress), async () => {
    if (!guard(await currentSession(), saved)) throw Object.assign(new Error("本机工作区已切换，未保存此次操作。请刷新后重试。"), {status:409});
  });
}

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== site.origin || !url.pathname.startsWith(site.pathname + "api/")) return;
  const route = "/" + url.pathname.slice(site.pathname.length);
  event.respondWith(dispatch(event.request, route, event.clientId).catch(reason => {
    if (reason.name === "QuotaExceededError") return error("浏览器存储空间不足，病例未保存，请释放空间后重试。",507);
    return error(reason.message || "工作台操作失败，请重试。",reason.status || 500);
  }));
});
