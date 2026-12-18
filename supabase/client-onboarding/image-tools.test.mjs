import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import ts from 'typescript';

// STEP 08-1: browser-only image crop/resize helpers (no server upload, no cost).
const root=new URL('../../',import.meta.url);
const read=p=>fs.readFileSync(new URL(p,root),'utf8');
const js=ts.transpileModule(read('app/_lib/image-tools.ts'),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const v=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const inside=(r,w,h)=>r.x>=0&&r.y>=0&&r.width>=1&&r.height>=1&&r.x+r.width<=w&&r.y+r.height<=h&&[r.x,r.y,r.width,r.height].every(Number.isInteger);

test('file check accepts only png/jpeg/webp/gif up to 30MB',()=>{
  for(const type of ['image/png','image/jpeg','image/webp','image/gif']) assert.equal(v.checkImageFile({type,size:1}).ok,true);
  for(const type of ['image/svg+xml','image/heic','text/html','']) assert.equal(v.checkImageFile({type,size:1}).ok,false);
  assert.equal(v.checkImageFile({type:'image/png',size:0}).ok,false);
  assert.equal(v.checkImageFile({type:'image/png',size:30*1024*1024}).ok,true);
  assert.equal(v.checkImageFile({type:'image/png',size:30*1024*1024+1}).ok,false);
});

test('pixel limits keep canvases within mobile Safari bounds',()=>{
  assert.equal(v.checkImageSize(4096,4096).ok,true);
  assert.equal(v.checkImageSize(4097,4096).ok,false);
  assert.equal(v.checkImageSize(8192,2048).ok,true);
  assert.equal(v.checkImageSize(8193,1).ok,false);
  assert.equal(v.checkImageSize(0,10).ok,false);
  assert.equal(v.checkImageSize(1.5,10).ok,false);
});

test('output type, extension and safe file name',()=>{
  assert.equal(v.defaultOutputType('image/jpeg'),'image/jpeg');
  assert.equal(v.defaultOutputType('image/webp'),'image/webp');
  assert.equal(v.defaultOutputType('image/gif'),'image/png');
  assert.equal(v.outputFileName('사진.final.JPG','crop','image/jpeg'),'사진.final-crop.jpg');
  assert.equal(v.outputFileName('a/b\\c:*?"<>|.png','800x600','image/webp'),'abc-800x600.webp');
  assert.equal(v.outputFileName('.png','crop','image/png'),'image-crop.png');
  assert.ok(v.outputFileName('x'.repeat(300)+'.png','crop','image/png').length<=110);
});

test('initial crop is centered, inside, and keeps the aspect',()=>{
  const free=v.initialCrop(1000,500,null);
  assert.deepEqual(free,{x:100,y:50,width:800,height:400});
  const sq=v.initialCrop(1000,500,1);
  assert.deepEqual(sq,{x:250,y:0,width:500,height:500});
  const wide=v.initialCrop(300,1000,16/9);
  assert.equal(wide.width,300); assert.equal(wide.height,169); assert.ok(inside(wide,300,1000));
  assert.ok(inside(v.initialCrop(1,1,9/16),1,1));
});

test('move stays inside the image',()=>{
  const s={x:10,y:10,width:50,height:50};
  assert.deepEqual(v.moveCrop(s,-100,-100,200,100),{x:0,y:0,width:50,height:50});
  assert.deepEqual(v.moveCrop(s,1000,1000,200,100),{x:150,y:50,width:50,height:50});
  assert.deepEqual(v.moveCrop(s,5.4,4.6,200,100),{x:15,y:15,width:50,height:50});
});

test('resize anchors the opposite corner and never leaves the image',()=>{
  const s={x:100,y:100,width:200,height:100};
  const se=v.resizeCrop(s,'se',50,20,null,1000,1000);
  assert.deepEqual(se,{x:100,y:100,width:250,height:120});
  const nw=v.resizeCrop(s,'nw',-500,-500,null,1000,1000);
  assert.deepEqual(nw,{x:0,y:0,width:300,height:200});
  const tiny=v.resizeCrop(s,'se',-1000,-1000,null,1000,1000);
  assert.deepEqual(tiny,{x:100,y:100,width:8,height:8});
  for(const h of ['nw','ne','sw','se']) for(const d of [-5000,-7,0,9,5000]) for(const a of [null,1,16/9,9/16]){
    const r=v.resizeCrop(s,h,d,-d/2,a,640,480);
    assert.ok(inside(r,640,480),JSON.stringify({h,d,a,r}));
  }
});

test('resize with aspect keeps the ratio within rounding',()=>{
  const s={x:0,y:0,width:160,height:90};
  for(const [dx,dy] of [[100,0],[0,100],[400,10],[-50,-50],[5000,5000]]){
    const r=v.resizeCrop(s,'se',dx,dy,16/9,1920,1080);
    assert.ok(Math.abs(r.width/r.height-16/9)<0.02,JSON.stringify(r));
    assert.ok(inside(r,1920,1080));
  }
  const capped=v.resizeCrop({x:900,y:0,width:100,height:100},'se',5000,5000,1,1000,1000);
  assert.ok(inside(capped,1000,1000)); assert.equal(capped.width,capped.height);
});

test('linked and percent sizes are clamped integers',()=>{
  assert.deepEqual(v.linkedSize(4000,3000,'width',800),{width:800,height:600});
  assert.deepEqual(v.linkedSize(4000,3000,'height',300),{width:400,height:300});
  assert.deepEqual(v.linkedSize(1,1000,'width',1),{width:1,height:1000});
  assert.deepEqual(v.linkedSize(1000,1,'width',10),{width:10,height:1});
  assert.deepEqual(v.percentSize(1000,500,50),{width:500,height:250});
  assert.deepEqual(v.percentSize(5000,5000,200),{width:8192,height:8192});
  assert.equal(v.checkResize(8192,8192).ok,false);
});

test('size input parsing rejects decimals, signs, text and huge values',()=>{
  assert.equal(v.parseSide(' 800 '),800);
  for(const t of ['','-1','1.5','1e3','abc','123456','８００']) assert.equal(v.parseSide(t),null,t);
  assert.equal(v.checkResize(0,10).ok,false);
  assert.deepEqual(v.checkResize(800,600),{ok:true,width:800,height:600});
});

test('image tool pages stay browser-only: no fetch, upload or server route',()=>{
  const files=['app/_lib/image-tools.ts','app/_lib/image-canvas.ts','app/_hooks/use-image-file.ts','app/_components/tools-image-crop.tsx','app/_components/tools-image-resize.tsx','app/_components/tools-image-picker.tsx','app/_components/tools-image-output.tsx','app/_components/tools-done-panel.tsx','app/_components/tools-step-frame.tsx','app/_components/tools-mode-dialog.tsx','app/_components/tools-mode-toggle.tsx','app/_hooks/use-tools-mode.ts','app/_lib/image-handoff.ts'];
  for(const f of files){
    const s=read(f);
    assert.doesNotMatch(s,/\bfetch\(|XMLHttpRequest|sendBeacon|FormData|WebSocket|supabase/i,f);
  }
  assert.match(read('app/_lib/image-canvas.ts'),/imageOrientation: "from-image"/);
  assert.match(read('app/_lib/image-canvas.ts'),/blob\.type !== type/);
});

test('tool mode is remembered only in this browser and the hand-off is one-shot memory',()=>{
  const mode=read('app/_hooks/use-tools-mode.ts');
  assert.match(mode,/TOOLS_MODE_KEY = "hollobiz\.tools\.mode"/);
  assert.match(mode,/value === "guided" \|\| value === "all"/);
  assert.match(mode,/localStorage\.setItem/);
  assert.doesNotMatch(mode,/cookie/i);
  const dialog=read('app/_components/tools-mode-dialog.tsx');
  assert.match(dialog,/open=\{mode === null\}/);
  assert.match(read('app/_components/tools-layout.tsx'),/<ToolsModeDialog \/>/);
  const handoff=read('app/_lib/image-handoff.ts');
  assert.match(handoff,/pending = null;\n  return file;/);
  assert.doesNotMatch(handoff,/localStorage|sessionStorage|indexedDB/);
});
