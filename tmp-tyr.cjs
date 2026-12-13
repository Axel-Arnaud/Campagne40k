const r=require('./data/rules.json');
const d=r.datasheets.find(x=>x.name==='Tyrannocyte');
(d.abilities||[]).forEach(a=>console.log('---',a.name,'\n',String(a.text||'').slice(0,500)));
