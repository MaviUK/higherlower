const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"apikey, content-type, authorization, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const send=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function hash(token:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)))).map(x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return send({error:"method"},405);
 try{
  const raw=await req.text();if(raw.length>160000)return send({error:"too_large"},413);
  const b=JSON.parse(raw);if(!b||typeof b!=="object")return send({error:"invalid_request"},400);
  if(b.action!=="practice_round"&&raw.length>2048)return send({error:"too_large"},413);
  let fn:string,params:Record<string,unknown>;
  if(b.action==="board"||b.action==="daily_board"){fn=b.action==="board"?"hl_ranked_board":"hl_daily_board";params={};}
  else if(b.action==="public_profile"){
   if(typeof b.nickname!=="string"||! /^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(b.nickname)||b.nickname.trim()!==b.nickname)return send({error:"invalid_profile"},400);
   fn="hl_public_profile";params={p_nickname:b.nickname};
  }
  else if(b.action==="game_catalog"){fn="hl_game_catalog";params={};}
  else if(b.action==="practice_round"){
   const metrics=["goals","appearances","assists","minutes","yellow_cards","red_cards","wins","draws","losses","international_caps","international_goals","height_cm","weight_kg","win_percentage","goals_per_appearance","assists_per_appearance","minutes_per_appearance"];
   const validPair=(k:unknown)=>typeof k==="string"&&k.length<=100&&/^pl-[0-9]+\|pl-[0-9]+\|[a-z_]+$/.test(k)&&(metrics.includes(k.split("|")[2])||k.split("|")[2]==="clean_sheets");
   if(!Array.isArray(b.used)||b.used.length>1000||!b.used.every(validPair)||!Array.isArray(b.recent)||b.recent.length>600||!b.recent.every(validPair)||!(b.previous===null||typeof b.previous==="string"&&/^pl-[0-9]+$/.test(b.previous))||!["mixed",...metrics].includes(b.mode))return send({error:"invalid_request"},400);
   fn="hl_practice_round";params={p_used:b.used,p_previous:b.previous,p_recent:b.recent,p_mode:b.mode};
  }
  else if(b.action==="friend_status"){
   if(typeof b.challenge_id!=="string"||!uuid.test(b.challenge_id))return send({error:"invalid_request"},400);
   fn="hl_friend_status";params={p_challenge_id:b.challenge_id};
  }
  else if(b.action==="period_board"){
   if(!["weekly","monthly"].includes(b.period))return send({error:"invalid_period"},400);
   fn="hl_period_board";params={p_period:b.period};
  }
  else {
   if(typeof b.token!=="string"||! /^[0-9a-f]{64}$/.test(b.token))return send({error:"invalid_profile"},400);
   const p_token_hash=await hash(b.token);
   if(b.action==="achievements"){fn="hl_achievement_status";params={p_token_hash};}
   else if(b.action==="profile_visibility"){
    if(typeof b.show_details!=="boolean")return send({error:"invalid_request"},400);
    fn="hl_set_profile_visibility";params={p_token_hash,p_show_details:b.show_details};
   }
   else if(b.action==="friend_create"||b.action==="friend_join"){
    if(typeof b.nickname!=="string"||! /^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(b.nickname)||b.nickname.trim()!==b.nickname)return send({error:"invalid_profile"},400);
    if(b.action==="friend_create"){
     if(typeof b.request_id!=="string"||!uuid.test(b.request_id))return send({error:"invalid_request"},400);
     fn="hl_friend_create";params={p_token_hash,p_nickname:b.nickname,p_request_id:b.request_id};
    }else{
     if(typeof b.challenge_id!=="string"||!uuid.test(b.challenge_id))return send({error:"invalid_request"},400);
     fn="hl_friend_join";params={p_token_hash,p_nickname:b.nickname,p_challenge_id:b.challenge_id};
    }
   }
   else if(b.action==="start"||b.action==="daily_start"){
    if(typeof b.nickname!=="string"||! /^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(b.nickname)||b.nickname.trim()!==b.nickname)return send({error:"invalid_profile"},400);
    fn=b.action==="daily_start"?"hl_start_daily":"hl_start_ranked";params={p_token_hash,p_nickname:b.nickname};
   }else if(b.action==="answer"||b.action==="daily_answer"||b.action==="friend_answer"){
    if(typeof b.run_id!=="string"||!uuid.test(b.run_id)||typeof b.round_id!=="string"||!uuid.test(b.round_id)||!["higher","lower"].includes(b.guess))return send({error:"invalid_answer"},400);
    fn=b.action==="friend_answer"?"hl_friend_answer":b.action==="daily_answer"?"hl_answer_daily":"hl_answer_ranked";params={p_token_hash,p_run_id:b.run_id,p_round_id:b.round_id,p_guess:b.guess};
   }else return send({error:"invalid_action"},400);
  }
  const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key)throw Error("Missing server configuration");
  const res=await fetch(url+"/rest/v1/rpc/"+fn,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(params)});
  if(!res.ok){console.error("Ranked RPC failed",fn,res.status);return send({error:"unavailable"},503);}
  const data=await res.json();
  return send(data,data?.error?409:200);
 }catch(e){console.error("Ranked request failed",e instanceof Error?e.name:"unknown");return send({error:"unavailable"},503);}
});