'use strict';
const $ = id => document.getElementById(id);
const paths = {
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  list:'M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10',
  pulse:'M2 12h5l3-9 4 18 3-9h5',
  moon:'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  expand:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5',
  shrink:'M3 9h6V3m6 0v6h6M9 21v-6H3m18 0h-6v6',
  timer:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',
  refresh:'M20 10A8.3 8.3 0 0 0 6 6L3 9m0-5v5h5m-4 5a8.3 8.3 0 0 0 14 4l3-3m0 5v-5h-5',
  filter:'M3 6h18M6 12h12M9 18h6',
  activation:'M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M16 4a3.5 3.5 0 0 1 0 6.5M17 14a5 5 0 0 1 5 5v1',
  scan:'M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3M3 12h18M8 8v8m4-8v8m4-8v8',
  game:'M8 6h8q4 0 5 6l1 5c.4 3-2.2 4-4 2l-3-3H9l-3 3c-1.8 2-4.4 1-4-2l1-5q1-6 5-6ZM8 9v4m-2-2h4m5 1h.1M18 10h.1',
  points:'M12 2 4.5 13H11l-1 9 9.5-12H13z',
  check:'m5 12 4.5 4.5L19 7',
  flag:'M5 21V4q4-2 8 0t7 0v10q-3 2-7 0t-8 0',
  db:'M4 5a8 3 0 0 0 16 0 8 3 0 0 0-16 0v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0',
  cpu:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  ram:'M2 6h20v12H2zM6 10v3m4-3v3m4-3v3m4-3v3M6 18v2m4-2v2m4-2v2m4-2v2',
  server:'M3 4h18v6H3zM3 14h18v6H3zM6 7h.1M6 17h.1'
};
function svg(tag,attrs={}) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  return el;
}
function icon(key) {
  const el=svg('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.85,
    'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});
  el.append(svg('path',{d:paths[key]}));
  const i=document.createElement('i'); i.append(el); return i;
}
function node(tag,cls='',text='') {
  const el=document.createElement(tag);
  el.className=cls; el.textContent=text;
  return el;
}
document.querySelectorAll('[data-icon]').forEach(el=>el.replaceWith(icon(el.dataset.icon)));
const num = n=>n.toLocaleString('zh-CN');
const time = (ms,short=false)=>new Date(ms).toLocaleTimeString('zh-CN',{
  hour12:false, timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',...(short?{}:{second:'2-digit'})
});
function uptime(seconds) {
  const parts=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60];
  return parts.map(x=>String(x).padStart(2,'0')).join(':');
}
const metrics = {activation:'已激活人数',scan:'扫码打卡次数',game:'游戏结算局数',points:'全场贡献值'};
const kinds = {activation:'身份激活',scan:'扫码打卡',game:'游戏结算',ops:'现场操作'};
const series = Object.keys(kinds).slice(0,3);
const colors = {activation:'var(--blue)',scan:'var(--green)',game:'var(--purple)'};
const visible = new Set(series);
const titles = {overview:'现场监控',records:'活动记录',system:'系统状态'};
const acts = ['第一幕','第二幕','第三幕','第四幕','第五幕'];
let active='overview', page=0, range=60, current, lastEvent, lastTime, hover=null;
let minutes=[], grouped=[], chartBox, timer, fetching=false, connectionLost=false;

function theme(dark) {
  document.documentElement.classList.toggle('dark',dark);
  $('theme').replaceChildren(icon(dark?'sun':'moon'));
  $('theme').title=dark?'切换浅色模式':'切换深色模式';
  $('theme').setAttribute('aria-label',$('theme').title);
}
theme(localStorage.getItem('bao-theme')==='dark');
$('theme').onclick=()=>{
  const dark=!document.documentElement.classList.contains('dark');
  theme(dark);
  localStorage.setItem('bao-theme',dark?'dark':'light');
};
$('expand').hidden=!document.fullscreenEnabled;
$('expand').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
document.onfullscreenchange=()=>{
  const full=!!document.fullscreenElement;
  $('expand').replaceChildren(icon(full?'shrink':'expand'));
  $('expand').title=full?'退出全屏':'进入全屏';
  $('expand').setAttribute('aria-label',$('expand').title);
};

function makeSeries(event) {
  const rows=Array.from({length:180},()=>({activation:0,scan:0,game:0,points:0}));
  for(const row of event.buckets) if(row.age>=0 && row.age<180) rows[179-row.age]=row;
  return rows;
}
function sum(rows,key) { return rows.reduce((total,r)=>total+r[key],0); }
function buckets(rows,step) {
  const result=[];
  for(let i=0;i<rows.length;i+=step) {
    const part=rows.slice(i,i+step);
    result.push(Object.fromEntries(Object.keys(metrics).map(k=>[k,sum(part,k)])));
  }
  return result;
}
// 每段的控制点都在相邻的两个值之间，零值不会插出负数。
function curve(points) {
  let d='M'+points[0].join(' ');
  for(let i=1;i<points.length;i++) {
    const [x,y]=points[i], [ax,ay]=points[i-1],offset=(x-ax)*.42;
    d+=' C'+(ax+offset)+' '+ay+' '+(x-offset)+' '+y+' '+x+' '+y;
  }
  return d;
}
function drawLine(canvas,id,color,points,base,width,opacity) {
  const gradient=svg('linearGradient',{id,x1:'0',x2:'0',y1:'0',y2:'1'});
  gradient.append(svg('stop',{'stop-color':color,'stop-opacity':opacity}),svg('stop',{offset:'100%','stop-color':color,'stop-opacity':0}));
  const d=curve(points);
  canvas.append(gradient,svg('path',{d:d+' L'+points.at(-1)[0]+' '+base+' L'+points[0][0]+' '+base+'Z',fill:'url(#'+id+')'}),
    svg('path',{d,fill:'none',stroke:color,'stroke-width':width,'stroke-linejoin':'round','stroke-linecap':'round'}));
}
function renderMetrics(e) {
  const short=buckets(minutes.slice(-30),2);
  $('metrics').replaceChildren(...Object.entries(metrics).map(([key,label])=>{
    const card=node('article','metric '+key);
    const h=node('div','metric-label'); h.append(icon(key),label);
    const delta=node('div','delta');
    delta.append(node('b','','+'+num(sum(minutes.slice(-15),key))),'近 15 分钟');
    const spark=svg('svg',{viewBox:'0 0 110 46',preserveAspectRatio:'none',class:'spark','aria-hidden':'true'});
    const peak=Math.max(...short.map(r=>r[key]),1);
    const low=Math.min(...short.map(r=>r[key]))*.72;
    const dots=short.map((r,i)=>[2+i*106/(short.length-1),42-(r[key]-low)*38/(peak-low)]);
    drawLine(spark,'spark-'+key,'currentColor',dots,46,2,.23);
    const number=num(e[key]);
    card.append(h,node('strong','',number),delta,spark);
    if (number.length>6) card.classList.add('long');
    return card;
  }));
}
for(const name of series) {
  const button=node('button',name);
  button.append(node('b','dot-key'),kinds[name]);
  button.setAttribute('aria-pressed','true');
  button.onclick=()=>{
    if (visible.has(name)) {if (visible.size===1) return; visible.delete(name);} else visible.add(name);
    button.setAttribute('aria-pressed',String(visible.has(name)));
    drawTrend();
  };
  $('legend').append(button);
}
const intervalLabel=node('span','interval-label');
$('legend').append(intervalLabel);
$('ranges').onclick=ev=>{
  if (!ev.target.dataset.range) return;
  range=Number(ev.target.dataset.range);
  for (const btn of $('ranges').children) btn.setAttribute('aria-pressed',String(btn===ev.target));
  hover=null; drawTrend();
};
function drawTrend() {
  const chart=$('chart'),w=chart.clientWidth,h=chart.clientHeight;
  if(!lastEvent||!w||!h) return;
  const step=range===15?1:range===60?2:6;
  intervalLabel.textContent='次数 / '+(step===1?'':step+' ')+'分钟';
  grouped=buckets(minutes.slice(-range),step);
  const max=Math.max(4,...grouped.flatMap(r=>[...visible].map(k=>r[k])));
  const unit=[1,2,3,4,5,8,10,15,20,25,40,50,75,100,150,200,250,500,1000].find(x=>x*4>=max) || Math.ceil(max/400)*100;
  const left=String(unit*4).length*7+14,right=w-7,base=h-27,top=11;
  const x=i=>left+(right-left)*i/(grouped.length-1),y=n=>base-(base-top)*n/(4*unit);
  chart.replaceChildren();
  const label=(tx,ty,text,align)=>{
    const el=svg('text',{x:tx,y:ty,'text-anchor':align});
    el.textContent=text; chart.append(el);
  };
  for(let j=0;j<=4;j++) {
    const cy=y(j*unit);
    chart.append(svg('line',{x1:left,x2:right,y1:cy,y2:cy,stroke:'var(--line)','stroke-dasharray':j?'4 4':''}));
    label(left-11,cy+4,num(unit*j),'end');
  }
  const labels=w<410?4:7;
  for(let i=0;i<labels;i++) {
    const index=Math.round(i*(grouped.length-1)/(labels-1));
    label(x(index),h-3,time(bucketEnd(index,step),true),i===0?'start':i===labels-1?'end':'middle');
  }
  for(const key of [...series].reverse().filter(k=>visible.has(k))) {
    const coords=grouped.map((r,i)=>[x(i),y(r[key])]);
    drawLine(chart,'series-'+key,colors[key],coords,base,2.4,.115);
    chart.append(svg('circle',{cx:right,cy:coords.at(-1)[1],r:4,fill:colors[key],stroke:'var(--surface)','stroke-width':1.75}));
  }
  chartBox={x,y,left,right,top,base,step};
  $('plot').setAttribute('aria-label','最近 '+range+' 分钟，每 '+step+' 分钟的互动次数。使用左右箭头查看各时段');
  showHover(hover);
}
function bucketEnd(i,step) {return Date.parse(lastEvent.time)-(grouped.length-i-1)*step*60000}
function showHover(i) {
  $('cross')?.remove();
  const tip=$('tooltip');
  if(i===null || !grouped[i]) {tip.hidden=true;hover=null;return;}
  hover=i;
  const {x,y,top,base,step}=chartBox;
  const group=svg('g',{id:'cross'}),cx=x(i),end=bucketEnd(i,step);
  group.append(svg('line',{x1:cx,x2:cx,y1:top,y2:base,stroke:'var(--muted)','stroke-dasharray':'3 4'}));
  tip.replaceChildren(time(end-step*60000,true)+' – '+time(end,true));
  for(const key of visible) {
    group.append(svg('circle',{cx,cy:y(grouped[i][key]),r:4.5,fill:colors[key],stroke:'var(--surface)','stroke-width':2}));
    const p=node('p',key);p.append(node('span','dot-key'),kinds[key],node('b','',num(grouped[i][key])));tip.append(p);
  }
  $('chart').append(group);
  tip.hidden=false;
  const fitsRight=cx+13+tip.offsetWidth<=$('plot').clientWidth;
  tip.style.left=Math.max(0,fitsRight?cx+13:cx-tip.offsetWidth-13)+'px';
  $('plot-text').textContent=tip.innerText;
}
$('plot').onpointermove=$('plot').onpointerdown=ev=>{
  if(!chartBox)return;
  const {left,right}=chartBox;
  const val=(ev.clientX-$('plot').getBoundingClientRect().left-left)/(right-left);
  showHover(Math.round(Math.min(1,Math.max(0,val))*(grouped.length-1)));
};
$('plot').onpointerleave=$('plot').onblur=()=>showHover(null);
$('plot').onkeydown=ev=>{
  if(ev.key==='Escape') return showHover(null);
  if(!['ArrowLeft','ArrowRight'].includes(ev.key))return;
  ev.preventDefault();
  const i=hover??(ev.key==='ArrowLeft'?grouped.length:-1);
  showHover(Math.min(grouped.length-1,Math.max(0,i+(ev.key==='ArrowLeft'?-1:1))));
};
new ResizeObserver(drawTrend).observe($('plot'));

for(let i=0;i<=40;i++){
  $('ticks').append(svg('line',{x1:150,y1:29,x2:150,y2:i%5===0?37:33,
    transform:'rotate('+(i*4.5-90)+' 150 137)',stroke:'var(--muted)',opacity:i%5===0?.6:.28,'stroke-width':1.2}));
}
function renderGauge(e) {
  const percent=Math.min(100,e.points/e.goal*100);
  $('value').setAttribute('stroke-dasharray',percent+' 100');
  $('value').style.visibility=percent?'visible':'hidden';
  $('needle').setAttribute('cx',150-121*Math.cos(Math.PI*percent/100));
  $('needle').setAttribute('cy',137-121*Math.sin(Math.PI*percent/100));
  $('ratio').replaceChildren((Math.floor(percent*10)/10).toFixed(1),node('small','','%'));
  $('goal').textContent=num(e.points)+' / '+num(e.goal)+' 点';
  $('published').textContent='已发布 '+e.acts.filter(a=>a.released).length+' / '+e.acts.length+' 幕';
  $('acts').replaceChildren(...e.acts.map(a=>{
    const item=node('div','act'+(a.released?' done':a.reached?' ready':''));
    const badge=node('b');
    badge.append(a.released?icon('check'):String(a.position_no));
    item.title=(a.released?'已发布':a.reached?'已达标':'未达标')+' · '+num(a.required_points)+' 点';
    item.append(badge,acts[a.position_no-1]);
    return item;
  }));
  const next=e.acts.find(a=>a.is_next);
  const note=e.phase==='post'?'活动已存档':e.phase==='pre'?'等待开场':!e.acts.length?'尚未配置章节':
    !next?'全部章节已发布':acts[next.position_no-1]+(next.reached?'已达标，等待发布':e.frozenAt?'未达标，已封榜':'还差 '+num(next.required_points-e.points)+' 点');
  $('next').replaceChildren(icon('flag'),note);
}
function table(container,titles,rows) {
  if(!rows.length) return $(container).replaceChildren(node('p','empty','暂无记录'));
  const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
  titles.forEach(title=>head.append(node('th','',title)));
  for(const cells of rows) {
    const row=body.insertRow();
    for(const cell of cells) row.insertCell().append(cell);
  }
  $(container).replaceChildren(table);
}
function records(id,list) {
  table(id,['时间','类型','活动内容','贡献'],list.map(r=>[
    time(r.at),node('span','tag '+r.kind,kinds[r.kind]),r.label,
    r.points?node('span','increase','+'+num(r.points)):'—'
  ]));
}
function item(label,value,ico,cls=''){
  const row=node('div','row'),title=node('span','item-title');
  if(ico) title.append(icon(ico));
  title.append(label);
  row.append(title,typeof value==='string'?node('strong',cls,value):value);
  return row;
}
function meter(n,maximum=100,percent=true){
  const wrap=node('div','meter'),bar=node('meter');
  bar.max=maximum||1;bar.value=n;
  bar.setAttribute('aria-label',num(n)+(percent?'%':' 次'));
  wrap.append(bar,node('strong','',num(n)+(percent?'%':'')));
  return wrap;
}
function renderRecords(e) {
  const type=$('filter').value;
  const list=e.recent.filter(r=>!type || type===r.kind);
  const pages=Math.max(1,Math.ceil(list.length/10));
  page=Math.min(page,pages-1);
  records('entries',list.slice(10*page,10*page+10));
  $('page-label').textContent='共 '+list.length+' 条　'+(page+1)+' / '+pages;
  $('prev').disabled=page===0;$('forward').disabled=page>=pages-1;
  $('stations').replaceChildren(...e.stations.map(p=>item(p.title+(p.enabled?'':'（已停用）'),meter(p.hits,e.stations[0].hits,false))));
  $('chapters').replaceChildren(...e.acts.map(a=>item(acts[a.position_no-1]+' · '+num(a.required_points)+' 点',
    a.released?'已发布':e.phase==='post'?'未发布':a.reached?'已达标':'未达标',null,a.released?'good':'')));
  if(!e.acts.length) $('chapters').textContent='暂未配置';
  if(!e.stations.length) $('stations').textContent='暂未配置';
}
$('prev').onclick=()=>{page--;renderRecords(lastEvent)};
$('forward').onclick=()=>{page++;renderRecords(lastEvent)};
$('filter').onchange=()=>{page=0;renderRecords(lastEvent)};

function renderSystem(data) {
  const s=data.system,dbError=data.error==='DATABASE_ERROR';
  const load=()=>[item('CPU 使用率',s.cpu===null?'—':meter(s.cpu),'cpu'),item('内存使用率',meter(s.memory),'ram')];
  const db=()=>item('数据库连接',dbError?'异常':'正常','db',dbError?'error':'good');
  const latency=()=>item('查询耗时',s.ms+' ms','pulse');
  const up=()=>item('监控运行时长',uptime(s.uptime),'timer');
  $('health-rows').replaceChildren(db(),latency(),...load(),up());
  $('runtime').replaceChildren(item('数据源',data.demo?'PGlite · 演示':'PostgreSQL','server'),db(),latency(),
    item('采样次数',num(s.checks)),item('采样失败',num(s.failures),null,s.failures?'error':''),
    item('监控进程内存',s.rss+' MB'),up());
  $('machine').replaceChildren(...load());
  table('samples',['采样时间','查询耗时','CPU','内存','状态'],s.history.map(r=>[
    time(r.time),r.ms+' ms',r.cpu===null?'—':r.cpu+'%',r.memory+'%',
    node('span',r.error?'error':'good',r.error?(r.error==='EVENT_NOT_FOUND'?'无场次':'失败'):'正常')
  ]));
}
function render() {
  const err=connectionLost?'OFFLINE':current?.error;
  const reason={OFFLINE:'监控服务连接中断',DATABASE_ERROR:'无法读取活动数据库',EVENT_NOT_FOUND:'数据库中找不到指定场次'};
  $('health').textContent=err?(err==='OFFLINE'?'连接中断':'采样异常'):current?'服务正常':'连接中';
  $('health').parentElement.className='health '+(err?'bad':current?'ok':'');
  $('notice').hidden=!err;
  if(err) {
    const held=active==='system' ? connectionLost&&current?.now : lastTime;
    $('notice').textContent=reason[err]+(held?'。保留 '+time(held)+' 的上次成功数据。':'。')+'请检查连接或配置后刷新。';
  }
  if(current) {
    $('mode').hidden=false;
    $('mode').classList.toggle('live',!current.demo);
    $('mode').textContent=current.demo?'演示数据':'PostgreSQL';
    $('updated').textContent=(err?'上次采样 ':'更新于 ')+time(current.now);
    if(lastEvent) {
      const e=lastEvent;
      $('phase').hidden=active==='system';
      $('phase').textContent=e.phase==='post'?'已存档':e.frozenAt?'已封榜':e.phase==='pre'?'展前':'进行中';
      $('phase').classList.toggle('inactive',e.phase!=='in'||!!e.frozenAt);
    }
    renderSystem(current);
  } else if(err) $('updated').textContent='未连接';
  $('pending').hidden=!!current||!!err;
  for(const id in titles) $(id).hidden=active!==id || (id==='system'?!current:!lastEvent);
  if(active==='overview'&&lastEvent){
    renderMetrics(lastEvent);drawTrend();renderGauge(lastEvent);records('recent',lastEvent.recent.slice(0,5));
  }
  if(active==='records'&&lastEvent) renderRecords(lastEvent);
}
function route() {
  const key=location.hash.slice(1);
  active=Object.hasOwn(titles,key)?key:'overview';
  $('title').textContent=titles[active];
  document.title='BAO 4.0 · '+titles[active];
  document.querySelectorAll('nav a').forEach(a=>{
    if(a.hash==='#'+active) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  render();window.scrollTo(0,0);
}
function schedule() {
  clearTimeout(timer);
  const delay=Number($('interval').value);
  if(delay && !document.hidden) timer=setTimeout(refresh,delay);
}
async function refresh() {
  if(fetching) return;
  clearTimeout(timer);fetching=true;$('reload').disabled=true;
  try {
    const response=await fetch('/api/monitor',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    const data=await response.json();
    if(!data.system || (!response.ok&&!data.error)) throw Error('snapshot');
    if(current && current.demo!==data.demo) {lastEvent=null;lastTime=null}
    current=data;connectionLost=false;
    if(data.event) {lastEvent=data.event;lastTime=data.now;minutes=makeSeries(lastEvent)}
  } catch {connectionLost=true}
  finally {
    fetching=false;$('reload').disabled=false;
    schedule();render();
  }
}
$('reload').onclick=refresh;
$('interval').onchange=()=>Number($('interval').value)?refresh():schedule();
window.onhashchange=route;
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&Number($('interval').value)) refresh(); else schedule();
});
route();refresh();
