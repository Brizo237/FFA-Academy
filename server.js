const express=require('express'),{Pool}=require('pg'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),limit=require('express-rate-limit');
const {JWT_SECRET:S,DATABASE_URL,ANTHROPIC_API_KEY:KEY,AI_MODEL}=process.env;
if(!S||!DATABASE_URL) throw new Error('Set DATABASE_URL and JWT_SECRET in .env');
const db=new Pool({connectionString:DATABASE_URL}),q=async(s,p)=>(await db.query(s,p)).rows;
const app=express();app.use(express.json({limit:'20kb'}),express.static('public'));
const h=f=>(req,res)=>f(req,res).catch(e=>{console.error(e);res.status(500).json({error:'Server error'})});
const auth=(...roles)=>(req,res,next)=>h(async()=>{
 let id;try{id=jwt.verify((req.headers.authorization||'').slice(7),S).id}catch{return res.status(401).json({error:'Please log in'})}
 const [u]=await q('select * from users where id=$1 and approved',[id]);
 if(!u||(roles.length&&!roles.includes(u.role)))return res.status(403).json({error:'Not allowed'});
 req.user=u;next()})(req,res);
const slow=limit({windowMs:900000,limit:30});

app.get('/api/subjects',h(async(req,res)=>res.json(await q('select id,name,level from subjects order by name'))));
app.post('/api/register',slow,h(async(req,res)=>{
 const {name,email,password,phone,school,level,subjects=[]}=req.body;
 if(!name||!email||!password||password.length<8||!['OL','AL','TVEE'].includes(level))return res.status(400).json({error:'Fill all fields; password needs 8+ characters'});
 const c=await db.connect();
 try{await c.query('begin');
  const {rows:[u]}=await c.query('insert into users(name,email,password,phone,school,level) values($1,$2,$3,$4,$5,$6) returning id',[name,email.toLowerCase(),await bcrypt.hash(password,12),phone,school,level]);
  await c.query('insert into enrolments select $1,id from subjects where id=any($2::int[]) and level=$3',[u.id,subjects,level]);
  await c.query('commit');res.status(201).json({message:'Registered. Wait for admin approval.'});
 }catch(e){await c.query('rollback');if(e.code==='23505')return res.status(409).json({error:'Email already registered'});throw e}
 finally{c.release()}}));
app.post('/api/login',slow,h(async(req,res)=>{
 const [u]=await q('select * from users where email=$1',[String(req.body.email).toLowerCase()]);
 if(!u||!await bcrypt.compare(String(req.body.password),u.password))return res.status(401).json({error:'Wrong email or password'});
 if(!u.approved)return res.status(403).json({error:'Account awaiting approval'});
 res.json({token:jwt.sign({id:u.id},S,{expiresIn:'1d'}),role:u.role})}));

app.get('/api/dashboard',auth('student'),h(async(req,res)=>{
 const u=req.user,p=[u.id];
 const lessons=await q(`select l.id,l.title,s.name subject,c.done_at is not null done from lessons l join subjects s on s.id=l.subject_id join enrolments e on e.subject_id=s.id and e.user_id=$1 left join completions c on c.lesson_id=l.id and c.user_id=$1 order by l.id`,p);
 const subjects=await q('select s.name,t.name teacher from enrolments e join subjects s on s.id=e.subject_id left join users t on t.id=s.teacher_id where e.user_id=$1',p);
 const classes=await q(`select c.title,c.starts_at,c.link from classes c join enrolments e on e.subject_id=c.subject_id where e.user_id=$1 and c.starts_at>now()-interval '1 hour' order by c.starts_at limit 5`,p);
 const days=(await q(`select distinct to_char(done_at at time zone 'Africa/Douala','YYYY-MM-DD') d from completions where user_id=$1`,p)).map(r=>r.d);
 const day=n=>new Date(Date.now()+3600000-n*86400000).toISOString().slice(0,10);
 let streak=0,i=days.includes(day(0))?0:1;while(days.includes(day(i++)))streak++;
 res.json({name:u.name,studentId:u.student_id,points:lessons.filter(l=>l.done).length*5,streak,lessons,subjects,classes})}));
app.post('/api/lessons/:id/complete',auth('student'),h(async(req,res)=>{
 await q('insert into completions(user_id,lesson_id) select $1,l.id from lessons l join enrolments e on e.subject_id=l.subject_id and e.user_id=$1 where l.id=$2 and (not l.premium or $3) on conflict do nothing',[req.user.id,Number(req.params.id)||0,req.user.premium]);
 res.json({ok:true})}));

app.get('/api/admin/pending',auth('admin'),h(async(req,res)=>res.json(await q('select id,name,email,level from users where not approved'))));
app.post('/api/admin/approve/:id',auth('admin'),h(async(req,res)=>{
 const r=await q(`update users set approved=true,student_id='FFA-'||level||'-'||extract(year from now())||'-'||lpad(nextval('student_no')::text,4,'0') where id=$1 and not approved and role='student' returning student_id`,[Number(req.params.id)||0]);
 res.status(r.length?200:404).json(r[0]||{error:'No pending student'})}));
const teaches=async(u,sid)=>u.role==='admin'||(await q('select 1 from subjects where id=$1 and teacher_id=$2',[sid,u.id])).length>0;
for(const [path,table,cols] of [['lessons','lessons',['subject_id','title','body']],['classes','classes',['subject_id','title','starts_at','link']]])
 app.post('/api/'+path,auth('teacher','admin'),h(async(req,res)=>{
  if(!await teaches(req.user,Number(req.body.subject_id)||0))return res.status(403).json({error:'Not your subject'});
  if(req.body.link&&!/^https:\/\//.test(req.body.link))return res.status(400).json({error:'Link must start with https://'});
  await q(`insert into ${table}(${cols}) values(${cols.map((_,i)=>'$'+(i+1))})`,cols.map(c=>req.body[c]));res.status(201).json({ok:true})}));

app.post('/api/tutor',auth('student'),limit({windowMs:3600000,limit:20,keyGenerator:req=>'u'+req.user.id}),h(async(req,res)=>{
 if(!KEY)return res.status(503).json({error:'AI Tutor is not configured yet'});
 const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},
  body:JSON.stringify({model:AI_MODEL,max_tokens:800,system:`You are a tutor for Cameroon GCE ${req.user.level} students. Explain simply, step by step.`,messages:[{role:'user',content:String(req.body.question).slice(0,2000)}]})});
 if(!r.ok)return res.status(502).json({error:'Tutor unavailable'});
 res.json({answer:(await r.json()).content.map(c=>c.text||'').join('')})}));
require('./payments')(app,{q,h,auth});
app.get('/api/lessons/:id',auth('student'),h(async(req,res)=>{
 const [l]=await q('select l.title,l.body,l.premium from lessons l join enrolments e on e.subject_id=l.subject_id and e.user_id=$1 where l.id=$2',[req.user.id,Number(req.params.id)||0]);
 if(!l)return res.status(404).json({error:'Lesson not found'});
 if(l.premium&&!req.user.premium)return res.status(402).json({error:'Premium lesson. Pay to unlock.'});
 res.json(l)}));
app.listen(3000,()=>console.log('http://localhost:3000'));
