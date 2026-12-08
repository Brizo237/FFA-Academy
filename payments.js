const crypto=require('crypto'),E=process.env,price=Number(E.PREMIUM_PRICE||2000);
async function call(url,opt){const r=await fetch(url,{...opt,signal:AbortSignal.timeout(20000)});const t=await r.text();if(!r.ok)throw Error(url+' '+r.status+' '+t);return t?JSON.parse(t):{}}
const basic=(a,b)=>'Basic '+Buffer.from(a+':'+b).toString('base64');
async function momo(path,body,ref){
 const key={'Ocp-Apim-Subscription-Key':E.MOMO_KEY};
 const {access_token}=await call(E.MOMO_URL+'/collection/token/',{method:'POST',headers:{...key,authorization:basic(E.MOMO_USER,E.MOMO_SECRET)}});
 const headers={...key,authorization:'Bearer '+access_token,'X-Target-Environment':E.MOMO_ENV,'content-type':'application/json'};
 if(ref)headers['X-Reference-Id']=ref;
 return call(E.MOMO_URL+'/collection/v1_0/requesttopay'+path,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)})}
async function orange(path,body){
 const {access_token}=await call('https://api.orange.com/oauth/v3/token',{method:'POST',headers:{authorization:basic(E.OM_ID,E.OM_SECRET),'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'});
 return call(`https://api.orange.com/orange-money-webpay/${E.OM_ENV}/v1/${path}`,{method:'POST',headers:{authorization:'Bearer '+access_token,'content-type':'application/json'},body:JSON.stringify(body)})}
module.exports=(app,{q,h,auth})=>{
 app.post('/api/pay',auth('student'),h(async(req,res)=>{
  const {provider,phone}=req.body,id=req.user.id;
  if(req.user.premium)return res.status(400).json({error:'You already have Premium'});
  if(provider==='momo'){
   if(!E.MOMO_KEY)return res.status(503).json({error:'MTN MoMo is not configured yet'});
   if(!/^2376\d{8}$/.test(phone)&&E.MOMO_ENV!=='sandbox')return res.status(400).json({error:'Enter the number as 2376XXXXXXXX'});
   const ref=crypto.randomUUID();
   await q('insert into payments(ref,user_id,provider,amount) values($1,$2,$3,$4)',[ref,id,provider,price]);
   await momo('',{amount:String(price),currency:E.MOMO_ENV==='sandbox'?'EUR':'XAF',externalId:ref,payer:{partyIdType:'MSISDN',partyId:phone},payerMessage:'FFA Premium',payeeNote:'FFA Premium'},ref);
   return res.json({message:'Approve the payment on your phone, then press Check payment.'})}
  if(provider==='orange'){
   if(!E.OM_ID)return res.status(503).json({error:'Orange Money is not configured yet'});
   const ref=crypto.randomBytes(10).toString('hex');
   const r=await orange('webpayment',{merchant_key:E.OM_MERCHANT_KEY,currency:E.OM_ENV==='dev'?'OUV':'XAF',order_id:ref,amount:price,return_url:E.APP_URL,cancel_url:E.APP_URL,notif_url:E.APP_URL+'/api/orange/notify',lang:'en',reference:'FFA'});
   await q('insert into payments(ref,user_id,provider,amount,token) values($1,$2,$3,$4,$5)',[ref,id,provider,price,r.pay_token]);
   return res.json({url:r.payment_url})}
  res.status(400).json({error:'Choose MoMo or Orange Money'})}));
 // Never trust the browser or a callback: always ask the provider.
 app.post('/api/pay/check',auth('student'),h(async(req,res)=>{
  let paid=req.user.premium;
  for(const p of await q("select * from payments where user_id=$1 and status='PENDING' order by created desc limit 5",[req.user.id])){
   try{
    const {status}=p.provider==='momo'?await momo('/'+p.ref):await orange('transactionstatus',{order_id:p.ref,amount:p.amount,pay_token:p.token});
    const ok=['SUCCESSFUL','SUCCESS'].includes(status);
    if(ok){await q('update users set premium=true where id=$1',[p.user_id]);paid=true}
    if(ok||['FAILED','EXPIRED'].includes(status))await q('update payments set status=$2 where ref=$1',[p.ref,status]);
   }catch(e){console.error(e.message)}}
  res.json({premium:paid,price})}));
 app.post('/api/orange/notify',(req,res)=>res.sendStatus(200));
};
