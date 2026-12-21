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
  assert.equal(v.outputFileName('logo.png','','image/jpeg'),'logo.jpg');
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
  const files=['app/_lib/image-tools.ts','app/_lib/image-canvas.ts','app/_hooks/use-image-file.ts','app/_components/tools-image-crop.tsx','app/_components/tools-image-resize.tsx','app/_components/tools-image-picker.tsx','app/_components/tools-image-output.tsx','app/_components/tools-done-panel.tsx','app/_components/tools-step-frame.tsx','app/_components/tools-guide.tsx','app/_components/tools-image-compress.tsx','app/_components/tools-image-convert.tsx','app/_lib/image-handoff.ts'];
  for(const f of files){
    const s=read(f);
    assert.doesNotMatch(s,/\bfetch\(|XMLHttpRequest|sendBeacon|FormData|WebSocket|supabase/i,f);
  }
  assert.match(read('app/_lib/image-canvas.ts'),/imageOrientation: "from-image"/);
  assert.match(read('app/_lib/image-canvas.ts'),/blob\.type !== type/);
});

test('guided step-by-step is the only mode and the hand-off is one-shot memory',()=>{
  for(const f of ['app/_components/tools-image-crop.tsx','app/_components/tools-image-resize.tsx','app/_components/tools-image-compress.tsx','app/_components/tools-image-convert.tsx']){
    const src=read(f);
    assert.match(src,/<ToolsStepFrame/,f);
    assert.doesNotMatch(src,/localStorage|useToolsMode|guided/,f);
  }
  assert.equal(fs.existsSync(new URL('app/_hooks/use-tools-mode.ts',root)),false);
  assert.doesNotMatch(read('app/_components/tools-layout.tsx'),/ToolsModeDialog/);
  const handoff=read('app/_lib/image-handoff.ts');
  assert.match(handoff,/pending = null;\n  return file;/);
  assert.doesNotMatch(handoff,/localStorage|sessionStorage|indexedDB/);
});

test('compress: levels, output type, 1920 fit and saved percent',()=>{
  assert.deepEqual(v.COMPRESS_LEVELS.map(l=>l.value),['light','normal','strong']);
  assert.equal(v.compressQuality('normal'),0.8);
  assert.equal(v.compressQuality('strong'),0.65);
  assert.equal(v.compressQuality('x'),0.8);
  assert.equal(v.compressOutputType('image/jpeg'),'image/jpeg');
  for(const t of ['image/png','image/webp','image/gif']) assert.equal(v.compressOutputType(t),'image/webp');
  assert.deepEqual(v.fitWithin(4000,3000,1920),{width:1920,height:1440});
  assert.deepEqual(v.fitWithin(1000,5000,1920),{width:384,height:1920});
  assert.deepEqual(v.fitWithin(1920,1080,1920),{width:1920,height:1080});
  assert.deepEqual(v.fitWithin(8192,1,1920),{width:1920,height:1});
  assert.equal(v.savedPercent(1000,250),75);
  assert.equal(v.savedPercent(1000,1200),-20);
  assert.equal(v.savedPercent(0,10),0);
});

test('new image tools are listed and recommended to each other',()=>{
  const navs=read('app/_data/tools-navs.ts');
  for(const href of ['/tools/image-crop','/tools/image-resize','/tools/image-compress','/tools/image-convert']){
    assert.ok(navs.includes(`href: "${href}"`),href);
    assert.ok(fs.existsSync(new URL(`app/(transition)${href}/page.tsx`,root)),href);
    assert.match(read(`app/(transition)${href}/page.tsx`),/headerActionInline[\s\S]*<ToolsGuide/);
  }
  const done=read('app/_components/tools-done-panel.tsx');
  assert.match(done,/"\/tools\/image-compress": \["\/tools\/image-convert"/);
  assert.match(done,/"\/tools\/image-convert": \["\/tools\/image-compress"/);
});

test('convert hides the current format; compress previews every level before saving',()=>{
  assert.match(read('app/_components/tools-image-output.tsx'),/filter\(\(option\) => option\.value !== exclude\)/);
  assert.match(read('app/_components/tools-image-convert.tsx'),/exclude=\{image\.file\.type\}/);
  const c=read('app/_components/tools-image-compress.tsx');
  assert.match(c,/for \(const value of \["normal", "light", "strong"\] as const\)/);
  assert.match(c,/cancelled = true/);
  assert.match(c,/previews\.image === image && previews\.shrink === shrink/);
});

// STEP 08-1c: rotate/flip and text watermark helpers.
const N=v.ORIENTATION_NONE;
const corners=(w,h,o)=>[[0,0],[w,0],[0,h],[w,h]].map(([x,y])=>v.orientPoint(x,y,w,h,o));

test('rotate left/right cycles and swaps size',()=>{
  let o=N;
  for(let i=0;i<4;i++) o=v.rotateOrientation(o,'right');
  assert.deepEqual(o,N);
  assert.equal(v.rotateOrientation(N,'left').turns,3);
  assert.deepEqual(v.orientedSize(400,300,v.rotateOrientation(N,'right')),{width:300,height:400});
  assert.deepEqual(v.orientedSize(400,300,{turns:2,flipX:false,flipY:false}),{width:400,height:300});
  // 오른쪽으로 한 번: 왼쪽 위 모서리가 오른쪽 위로 간다
  assert.deepEqual(corners(4,2,{turns:1,flipX:false,flipY:false})[0],{x:2,y:0});
  // 왼쪽으로 한 번: 왼쪽 위 모서리가 왼쪽 아래로 간다
  assert.deepEqual(corners(4,2,{turns:3,flipX:false,flipY:false})[0],{x:0,y:4});
});

test('flips follow what the user sees, even after rotating',()=>{
  // 돌리지 않은 상태: 좌우 뒤집기 = 왼쪽 위 → 오른쪽 위
  assert.deepEqual(corners(4,2,v.flipOrientation(N,'horizontal'))[0],{x:4,y:0});
  assert.deepEqual(corners(4,2,v.flipOrientation(N,'vertical'))[0],{x:0,y:2});
  // 오른쪽으로 돌린 뒤 좌우 뒤집기: 화면에서 본 왼쪽 위↔오른쪽 위가 바뀌어야 한다
  for(const turns of [0,1,2,3]){
    const o={turns,flipX:false,flipY:false};
    const size=v.orientedSize(4,2,o);
    const before=corners(4,2,o), afterH=corners(4,2,v.flipOrientation(o,'horizontal')), afterV=corners(4,2,v.flipOrientation(o,'vertical'));
    before.forEach((p,i)=>{
      assert.deepEqual(afterH[i],{x:size.width-p.x,y:p.y},`h turns ${turns}`);
      assert.deepEqual(afterV[i],{x:p.x,y:size.height-p.y},`v turns ${turns}`);
    });
  }
});

test('orientation normalizes and detects no change',()=>{
  assert.equal(v.isOrientationNone(N),true);
  const both=v.flipOrientation(v.flipOrientation(N,'horizontal'),'vertical');
  assert.deepEqual(v.normalizeOrientation(both),{turns:2,flipX:false,flipY:false});
  assert.equal(v.isOrientationNone(v.flipOrientation(v.flipOrientation(N,'horizontal'),'horizontal')),true);
  assert.equal(v.isOrientationNone(v.rotateOrientation(N,'left')),false);
  // 정규화해도 결과 모양은 같다
  assert.deepEqual(corners(4,2,both),corners(4,2,v.normalizeOrientation(both)));
});

test('watermark text is one line, trimmed and limited to 40 characters',()=>{
  assert.equal(v.cleanWatermarkText('  가게\n이름\t  010 '),'가게 이름 010');
  assert.equal(v.cleanWatermarkText('   '),'');
  assert.equal(Array.from(v.cleanWatermarkText('가'.repeat(60))).length,40);
  assert.equal(Array.from(v.cleanWatermarkText('😀'.repeat(50))).length,40);
});

test('watermark size, alpha and placement stay inside the photo',()=>{
  assert.equal(v.watermarkFontPx(2000,1000,'medium'),55);
  assert.equal(v.watermarkFontPx(100,100,'small'),12);
  assert.ok(v.watermarkFontPx(1000,1000,'large')>v.watermarkFontPx(1000,1000,'medium'));
  assert.ok(v.watermarkAlpha('light')<v.watermarkAlpha('strong'));
  for(const p of ['bottom-right','bottom-left','top-right','top-left','center']){
    const b=v.watermarkBox(1000,600,300,60,p,40);
    assert.ok(b.x>=0&&b.y>=0&&b.x+300<=1000&&b.y+60<=600,p);
  }
  assert.deepEqual(v.watermarkBox(1000,600,300,60,'bottom-right',40),{x:660,y:500});
  assert.deepEqual(v.watermarkBox(1000,600,300,60,'center',40),{x:350,y:270});
  // 글자가 사진보다 넓어도 왼쪽 여백부터 시작한다
  assert.deepEqual(v.watermarkBox(200,100,500,30,'bottom-right',10),{x:10,y:60});
  const tiles=v.watermarkTiles(1000,600,200,40);
  assert.ok(tiles.length>10&&tiles.length<=2000);
  const reach=Math.hypot(1000,600)/2;
  assert.ok(tiles.some(t=>t.x<=-reach)&&tiles.some(t=>t.x>=reach-320)&&tiles.some(t=>t.y<=-reach)&&tiles.some(t=>t.y>=reach-160));
  assert.ok(v.watermarkTiles(8192,8192,10,12).length<=2000);
});
