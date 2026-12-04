const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const {createVisibleStore}=load('src/lib/visibleStore.ts');
function fixture(active=true){
 let value={position:0};const sources=new Set(),visibilityListeners=new Set();
 const visibility={getSnapshot:()=>active,subscribe:fn=>{visibilityListeners.add(fn);return()=>visibilityListeners.delete(fn);}};
 const source={getSnapshot:()=>value,subscribe:fn=>{sources.add(fn);return()=>sources.delete(fn);}};
 return{source,visibility,sources,visibilityListeners,emit(position){value={position};sources.forEach(fn=>fn());},set(activeNext,notify=true){active=activeNext;if(notify)visibilityListeners.forEach(fn=>fn());},notifyVisibility(){visibilityListeners.forEach(fn=>fn());}};
}
test('native AppState maps active and initial null to visible and removes its listener',()=>{
 const listeners=new Set(),native={currentState:null,addEventListener:(name,fn)=>{assert.equal(name,'change');listeners.add(fn);return{remove:()=>listeners.delete(fn)};}};
 const {appVisibility}=load('src/lib/appVisibility.ts',{'react-native':{AppState:native}});
 assert.equal(appVisibility.getSnapshot(),true);let calls=0;const off=appVisibility.subscribe(()=>calls++);
 for(const [state,visible]of [['active',true],['inactive',false],['background',false],['active',true]]){native.currentState=state;listeners.forEach(fn=>fn(state));assert.equal(appVisibility.getSnapshot(),visible);}
 assert.equal(calls,4);off();assert.equal(listeners.size,0);
});
test('hidden status events do not publish or change the visible snapshot; resume publishes latest once',()=>{
 const f=fixture(),store=createVisibleStore(f.source,f.visibility),seen=[];const off=store.subscribe(()=>seen.push(store.getSnapshot()));
 f.emit(1);const visible=store.getSnapshot();assert.equal(seen.length,1);f.set(false);assert.equal(f.sources.size,0);
 for(let n=2;n<=10000;n++)f.emit(n);
 assert.equal(seen.length,1);assert.equal(store.getSnapshot(),visible);assert.equal(f.source.getSnapshot().position,10000);
 f.set(true);assert.equal(seen.length,2);assert.equal(store.getSnapshot().position,10000);assert.equal(f.sources.size,1);off();
});
test('overlapping UI roots and repeated visibility cycles share one source subscription and clean up idempotently',()=>{
 const f=fixture(),store=createVisibleStore(f.source,f.visibility);let a=0,b=0;
 const offA=store.subscribe(()=>a++),offB=store.subscribe(()=>b++);assert.equal(f.sources.size,1);assert.equal(f.visibilityListeners.size,1);
 for(let n=1;n<=20;n++){f.set(false);f.emit(n);f.set(false);assert.equal(f.sources.size,0);f.set(true);assert.equal(f.sources.size,1);}
 assert.equal(a,20);assert.equal(b,20);offA();offA();assert.equal(f.sources.size,1);offB();assert.equal(f.sources.size,0);assert.equal(f.visibilityListeners.size,0);
 f.emit(99);assert.equal(store.getSnapshot().position,99);const offC=store.subscribe(()=>{});assert.equal(f.sources.size,1);offC();assert.equal(f.sources.size,0);
});
test('a reader cannot swallow the pending foreground notification for an existing subscriber',()=>{
 const f=fixture(),store=createVisibleStore(f.source,f.visibility);let calls=0;const off=store.subscribe(()=>calls++);
 const before=store.getSnapshot();f.set(false);f.emit(20);f.set(true,false);assert.equal(store.getSnapshot(),before);
 f.notifyVisibility();assert.equal(calls,1);assert.equal(store.getSnapshot().position,20);off();
});
test('a background-mounted root stays frozen until foreground and never subscribes to hidden source events',()=>{
 const f=fixture(false),store=createVisibleStore(f.source,f.visibility);let calls=0;const off=store.subscribe(()=>calls++);
 assert.equal(f.sources.size,0);f.emit(7);assert.equal(store.getSnapshot().position,0);assert.equal(calls,0);
 f.set(true);assert.equal(store.getSnapshot().position,7);assert.equal(calls,1);off();
});
