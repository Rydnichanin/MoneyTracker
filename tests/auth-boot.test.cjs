const {test} = require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const boot=fs.readFileSync('_site/js/auth-boot.js','utf8');
function fake(route) {
  const elements=route==='helper'?{loginBtn:{},status:{textContent:''}}:{authSubmitBtn:{},loginError:{textContent:''}};
  const handlers={};
  const window={addEventListener:(name,fn)=>{handlers[name]=fn}};
  let timeout;
  const document={getElementById:key=>elements[key]};
  vm.runInNewContext(boot,{document,window,setTimeout:fn=>{timeout=fn}});
  return {window,handlers,note:elements.status||elements.loginError,timeout};
}
test('login taps get local feedback when module network load is blocked',()=>{
  const {window,handlers,note}=fake('index');
  window.submitEmailAuth();
  assert.match(note.textContent,/Вход ещё загружается/);
  handlers.error({target:{tagName:'SCRIPT',type:'module'}});
  assert.match(note.textContent,/Не удалось загрузить вход/);
  window.fbSignIn();
  assert.match(note.textContent,/Данные не удалены/);
});
test('Google helper works visibly if pending and diagnostics do not overwrite a ready SDK',()=>{
  const {window,note,timeout}=fake('helper');
  window.doLogin();assert.match(note.textContent,/Вход ещё загружается/);
  window.doLogin=()=>{note.textContent='SDK handled sign-in';};
  window.doLogin();
  timeout();
  assert.equal(note.textContent,'SDK handled sign-in');
});
test('both built entry paths and Firebase nested ES modules resolve same-origin with gstatic blocked',()=>{
  const index=fs.readFileSync('_site/index.html','utf8');
  const main=fs.readFileSync('_site/js/inline-01.js','utf8');
  const auth=fs.readFileSync('_site/auth.html','utf8');
  for(const doc of [index,auth]) assert.match(doc,/\.\/js\/auth-boot\.js/);
  for(const [src,path] of [[index,'./js/'],[main,'./'],[auth,'./js/']]){
    assert.ok(!src.includes('https://www.gstatic.com/firebasejs/10.7.1/'));
    for(const name of ['app','auth']) assert.ok(src.includes(path+'vendor/firebase/10.7.1/firebase-'+name+'.js'));
  }
  const sw=fs.readFileSync('_site/sw.js','utf8');
  for(const name of ['app','auth','firestore']){
    const path='js/vendor/firebase/10.7.1/firebase-'+name+'.js';
    assert.ok(sw.includes('./'+path));
    const sdk=fs.readFileSync('_site/'+path,'utf8');
    assert.ok(!sdk.includes('https://www.gstatic.com/firebasejs/10.7.1/'));
    if(name!=='app') assert.match(sdk,/from["']\.\/firebase-app\.js["']/);
  }
});
