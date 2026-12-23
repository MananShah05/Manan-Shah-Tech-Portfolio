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
    list:async () => ({data:[...objects.keys()].filter(name=>!name.includes("/")).map(name=>({id:"x",name}))}),
    createSignedUrls:async paths => ({data:paths.map(path=>({path,signedUrl:"https://test.supabase.co/storage/v1/object/sign/shared-files/"+path+"?token=test"})).reverse()})
  })}
};
const api = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
const limit = 1024 ** 3;
const part = 42 * 1024 ** 2;
// Reuse a single block on disk/memory while exercising every offset in the 1 GiB file.
const block = new Blob([new Uint8Array(part)]);
const file = {name:"test.zip", size:limit, slice:(a,b)=>block.slice(0,Math.min(b,limit)-a)};
test("reject oversized uploads and untrusted share URLs", async () => {
  assert.equal(api.validateUploadFile(file).valid,true);
  const oversized = {...file,size:limit+1};
  assert.equal(api.validateUploadFile(oversized).valid,false);
  await assert.rejects(api.startUpload(oversized,"",[],()=>{}).done,/1 GB/);
  assert.equal(api.validDownload("javascript:alert(1)"),false);
  assert.equal(api.validDownload("https://other.example/storage/v1/object/sign/shared-files/a?token=x"),false);
});
test("owner verification is mandatory", async () => {
  await api.signIn("fake");
  mock.rpc=async()=>({data:false});
  await assert.rejects(api.signIn("fake"),/allowed/);
  mock.rpc=async()=>({data:true});
});
test("1 GiB split, list, rename, signed download in order and delete", async () => {
  let sent = 0;
  await api.startUpload(file,"",[],n=>{assert.ok(n>=sent);sent=n}).done;
  assert.equal(sent,limit);
  assert.equal(objects.size,26);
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
  await assert.rejects(api.startUpload(file,"",[],()=>{}).done,/Connection lost/);
  assert.equal(objects.size,0);
});
test("canceling a large upload never publishes a file", async () => {
  failAt = -1;
  const handle = api.startUpload(file,"",[],()=>{});
  handle.cancel();
  await assert.rejects(handle.done,/canceled/);
  assert.equal(objects.size,0);
});
test("missing session and malformed signed parts fail closed", async () => {
  mock.auth.getSession=async()=>({data:{session:null}});
  await assert.rejects(api.startUpload(file,"",[],()=>{}).done,/Sign in/);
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
