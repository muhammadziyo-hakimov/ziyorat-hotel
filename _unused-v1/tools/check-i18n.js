// Run from the site folder: node tools/check-i18n.js  — checks every text has EN and UZ versions.
const fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('index.html','utf8');const ctx={window:{}};vm.runInNewContext(fs.readFileSync('assets/js/i18n.js','utf8'),ctx);
const keys=new Set([...html.matchAll(/data-i18n="([^"]+)"/g)].map(m=>m[1]));
for(const m of html.matchAll(/data-i18n-attr="([^"]+)"/g))m[1].split(';').forEach(p=>keys.add(p.split(':')[1]));
let bad=0;for(const l of ['en','uz']){const d=ctx.window.ZL_I18N[l];for(const k of keys)if(!(k in d)){console.log('MISSING',l,k);bad++}for(const k in d)if(!keys.has(k))console.log('UNUSED',l,k)}
console.log(keys.size,'keys;',bad?'FAIL':'OK');process.exit(bad?1:0);
