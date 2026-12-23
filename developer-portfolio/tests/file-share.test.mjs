// Run with node --test tests/file-share.test.mjs. All storage calls are local fakes.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: { contents: 'export * from "./src/files/fileShareClient"; export * from "./src/files/format"', resolveDir: process.cwd() },
  platform: "node", format: "esm", bundle: true, write: false,
  define: {
    "import.meta.env.VITE_SUPABASE_URL": '"https://test.supabase.co"',
    "import.meta.env.VITE_SUPABASE_ANON_KEY": '"test"',
    "import.meta.env.VITE_FILE_SHARE_EMAIL": '"owner@example.com"',
  },
  plugins: [{
    name: "storage-fixture",
    setup(b) {
      b.onResolve({filter: /^(@supabase\/supabase-js|tus-js-client)$/}, a => ({path:a.path, namespace:"fixture"}));
      b.onLoad({filter: /.*/, namespace:"fixture"}, () => ({
        contents: "export const createClient = () => globalThis.mock; export const Upload = globalThis.Transfer;"
      }));
    }
  }]
});
const objects = new Map();
let failAt = -1;
globalThis.Transfer = class {
  constructor(file, options) { this.file = file; this.options = options; }
  async findPreviousUploads() { return []; }
  async abort() {}
  async start() {
    const o = this.options;
    if (objects.size === failAt) return o.onError(new Error("offline"));
    objects.set(o.metadata.objectName, this.file);
    o.onProgress(this.file.size, this.file.size);
    o.onSuccess();
  }
};
const session = { user:{id:"owner"}, access_token:"fake" };
globalThis.window = { sessionStorage: {} };
globalThis.mock = {
  rpc: async () => ({ data:true }),
  auth:{
    getSession:async () => ({data:{session}}),
    signInWithPassword:async () => ({data:{session}}),
    signOut:async () => ({}),
  },
  storage:{from: () => ({
    upload:async (path, file) => { objects.set(path,file); return {}; },
    remove:async paths => { for(const path of paths) objects.delete(path); return {}; },
    move:async (from,to) => { objects.set(to,objects.get(from)); objects.delete(from); return {}; },
    list:async folder => {
      const prefix = folder ? folder + "/" : "";
      const items = new Map();
      for (const [path, blob] of objects) {
        if (!path.startsWith(prefix)) continue;
        const [name, rest] = path.slice(prefix.length).split("/");
        items.set(name, rest ? {name,id:null} : {name,id:path,metadata:{size:blob.size},created_at:new Date().toISOString()});
      }
      return {data:[...items.values()]};
    },
    download:async path => ({data:objects.get(path)}),
    createSignedUrls:async paths => ({data:paths.map(path=>({path,signedUrl:"https://test.supabase.co/storage/v1/object/sign/shared-files/"+path+"?token=test"})).reverse()})
  })}
};
const api = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
const limit = 1_000_000_000;
const part = 42 * 1024 ** 2;
// Reuse a single block on disk/memory while exercising every offset in the 1 GB file.
const block = new Blob([new Uint8Array(part)]);
const file = {name:"test.zip", size:limit, slice:(a,b)=>block.slice(0,Math.min(b,limit)-a)};
test("reject oversized uploads and untrusted share URLs", async () => {
  assert.equal(api.validateUploadFile(file).valid,true);
  const oversized = {...file,size:limit+1};
  assert.equal(api.validateUploadFile(oversized).valid,false);
  await assert.rejects(api.startDriveUpload(oversized,"",[],()=>{}).done,/1 GB/);
  assert.equal(api.validDownload("javascript:alert(1)"),false);
  assert.equal(api.validDownload("https://other.example/storage/v1/object/sign/shared-files/a?token=x"),false);
});
test("owner verification is mandatory", async () => {
  await api.signIn("fake");
  mock.rpc=async()=>({data:false});
  await assert.rejects(api.signIn("fake"),/allowed/);
  mock.rpc=async()=>({data:true});
});
test("1 GB split, list, rename, signed download in order and delete", async () => {
  let sent = 0;
  await api.startDriveUpload(file,"",[],n=>{assert.ok(n>=sent);sent=n}).done;
  assert.equal(sent,limit);
  assert.equal(objects.size,Math.ceil(limit / part) + 1);
  assert.equal(await api.driveUsage(),limit);
  const [entry] = await api.listFolder("");
  assert.equal(entry.size,limit);
  assert.equal(entry.name,file.name);
  await api.renameFile(entry,"renamed.zip",[]);
  const [renamed] = await api.listFolder("");
  assert.equal(renamed.name,"renamed.zip");
  const link = await api.createDownloadLink(renamed.path,renamed.name,600);
  assert.ok(api.validDownload(link));
  let index=0, bytes=0, closed=false;
  globalThis.fetch=async url=>{
    const path=new URL(url).pathname.split("shared-files/")[1];
    assert.ok(path.endsWith("/"+ index++ +".part"));
    return {ok:true,blob:async()=>objects.get(path)};
  };
  Object.defineProperty(navigator,"userActivation",{value:{isActive:true}});
  window.showSaveFilePicker=async()=>({createWritable:async()=>({
    write:async blob=>{bytes+=blob.size},close:async()=>{closed=true},abort:async()=>{}
  })});
  await api.triggerFileDownload(link,renamed.name);
  assert.ok(closed);
  assert.equal(bytes,limit);
  await api.deleteEntry(renamed);
  assert.equal(objects.size,0);
});
test("failed transfer removes completed parts and publishes no marker", async () => {
  failAt=2;
  await assert.rejects(api.startDriveUpload(file,"",[],()=>{}).done,/Connection lost/);
  assert.equal(objects.size,0);
});
test("canceling a large upload never publishes a file", async () => {
  failAt = -1;
  const handle = api.startDriveUpload(file,"",[],()=>{});
  handle.cancel();
  await assert.rejects(handle.done,/canceled/);
  assert.equal(objects.size,0);
});
test("missing session and malformed signed parts fail closed", async () => {
  mock.auth.getSession=async()=>({data:{session:null}});
  await assert.rejects(api.startDriveUpload(file,"",[],()=>{}).done,/Sign in/);
  const link=JSON.stringify({size:limit,urls:["https://test.supabase.co/storage/v1/object/sign/shared-files/a?token=test"]});
  assert.equal(api.validDownload(link),false);
  assert.equal(objects.size,0);
});

test("replace only removes original after upload succeeds", async () => {
  const original = {kind:"file",path:"old.txt"};
  objects.set(original.path, block);
  await assert.rejects(api.finishReplacement(original, Promise.reject(new Error("offline"))));
  assert.ok(objects.has(original.path));
  await api.finishReplacement(original, Promise.resolve("new.txt"));
  assert.equal(objects.has(original.path), false);
});

test("usage includes hidden parts", async () => {
  const storage = mock.storage;
  mock.storage = {from: () => ({list: async folder => ({data: folder
    ? [{id:"a",metadata:{size:42}}]
    : [{id:null,name:".ms-parts"},{id:"b",metadata:{size:3}}]})})};
  try { assert.equal(await api.driveUsage(), 45); }
  finally { mock.storage = storage; }
});

test("owner-only code finds nested notes, expires and fails after deletion", async () => {
  const path = "Docs/Private/note.txt";
  objects.set(path, new Blob(["Hello ☀"]));
  const [entry] = await api.listFolder("Docs/Private");
  const code = await api.retrievalCode(entry);
  assert.match(code, /^[A-Z0-9]{9}$/);
  await assert.rejects(api.retrieveFile(code), /Sign in/);
  mock.auth.getSession = async () => ({data:{session}});
  mock.rpc = async () => ({data:false});
  await assert.rejects(api.retrieveFile(code), /allowed/);
  mock.rpc = async () => ({data:true});
  assert.equal(await api.readNote(await api.retrieveFile(code.toLowerCase())), "Hello ☀");
  for (const age of [600, 36 ** 3]) {
    const old = await api.retrievalCode(entry, Math.floor(Date.now()/1000) - age);
    await assert.rejects(api.retrieveFile(old), /expired/);
  }
  objects.delete(path);
  await assert.rejects(api.retrieveFile(code), /expired/);
});
test("possible duplicates compare sanitized names and sizes", () => {
  assert.equal(api.possibleDuplicate(file, [file]), true);
  assert.equal(api.possibleDuplicate(file, [{...file,size:12}]), false);
  assert.equal(api.possibleDuplicate(file, [{...file,name:"new.zip"}]), false);
});
test("1 GB cap includes existing objects, pending uploads and multipart metadata", async () => {
  const send = f => api.startDriveUpload(f,"",[],()=>{}).done;
  const small = new File(["abc"], "test.txt");
  await assert.rejects(send({...file,size:1_000_000_001}), /1 GB/);
  objects.set("docs/old.zip", {size:999_999_997});
  const reservation = ".ms-reservations/1-" + crypto.randomUUID();
  objects.set(reservation, new Blob([]));
  await assert.rejects(send(small), /space/);
  assert.equal(objects.size,2);
  assert.deepEqual((await api.listFolder("")).map(e=>e.name),["docs"]);
  objects.delete(reservation);
  await send(small);
  assert.equal(await api.driveUsage(),1_000_000_000);
  assert.equal(objects.size,2);
  await assert.rejects(send(small), /space/);
  objects.clear();
});
