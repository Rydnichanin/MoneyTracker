const {test}=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const script=html.split('<script>').find(s=>s.includes('// Refresh gestures only belong')).split('</script>')[0];
function harness(user) {
 const events={}, timer=new Map(), state=new Set(), spinner=new Set(), cls=s=>({
   add:x=>s.add(x),remove:x=>s.delete(x),toggle:(x,on)=>on?s.add(x):s.delete(x)
 });
 const app={style:{display:user?'block':'none'}};
 const d={addEventListener:(k,f)=>events[k]=f,getElementById:k=>({
   'appScreen':app,'ptr-indicator':{classList:cls(state)},'ptr-spinner':{classList:cls(spinner)},'ptr-text':{}
 }[k])};
 let refreshes=0;
 const w={fbUser:user?{uid:'X'}:null,scrollY:0,addEventListener:(k,f)=>events[k]=f,
  render:()=>refreshes++};
 vm.runInNewContext(script,{window:w,document:d,setTimeout:f=>{timer.set(1,f);return 1},clearTimeout:k=>timer.delete(k)});
 const drag=distance=>{events.touchstart({touches:[{clientY:0}]});events.touchmove({touches:[{clientY:distance}]});};
 return {events,state,spinner,app,w,drag,timer,refreshes:()=>refreshes};
}
test('a login screen ignores refresh gestures and shows no overlay',()=>{
 const h=harness(false);h.drag(160);h.events.touchend({changedTouches:[{clientY:160}]});
 a.equal(h.state.size,0);a.equal(h.spinner.size,0);a.equal(h.timer.size,0);
});
test('touchcancel and pagehide clean up a stranded signed-in gesture',()=>{
 const h=harness(true);h.drag(160);a.equal(h.state.has('visible'),true);
 h.events.touchcancel();a.equal(h.state.size,0);a.equal(h.spinner.size,0);
 h.drag(100);h.events.touchend({changedTouches:[{clientY:100}]});a.equal(h.timer.size,1);
 h.events.pagehide();a.equal(h.timer.size,0);a.equal(h.state.size,0);
});
test('signed-in refresh still works and stops if the user leaves',()=>{
 const h=harness(true);h.drag(105);h.events.touchend({changedTouches:[{clientY:105}]});
 h.timer.get(1)();a.equal(h.refreshes(),1);a.equal(h.state.size,0);
 h.drag(105);h.events.touchend({changedTouches:[{clientY:105}]});
 h.w.fbUser=null;h.timer.get(1)();a.equal(h.refreshes(),1);
});
test('Firestore is not preloaded and is requested only for a current signed-in user',()=>{
 a.doesNotMatch(html,/modulepreload[^>]+firebase-firestore/);
 a.doesNotMatch(html,/from ["'][^"']+firebase-firestore/);
 a.match(html,/function ensureFirestore\(\)[\s\S]*?import\(["'][^"']+firebase-firestore/);
 a.match(html,/async function startApp\(user\) \{[\s\S]*?await ensureFirestore\(\)/);
 a.match(html,/if \(auth\.currentUser\?\.uid !== user\.uid\) return;/);
 assertOut();
});
function assertOut(){
 const deployed=fs.readFileSync('_site/index.html','utf8');
 a.equal(fs.readFileSync('_site/fresh.html','utf8'),deployed);
 const worker=fs.readFileSync('_site/sw.js','utf8');
 a.doesNotMatch(worker,/["']\.\/fresh\.html["']/);
}
