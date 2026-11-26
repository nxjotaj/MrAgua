import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive=promisify(scrypt);
const cookieName='mr_agua_session';
const lifetime=7*24*60*60;
const digest=value=>createHash('sha256').update(value).digest('hex');
const emailAddress=value=>typeof value==='string'?value.trim().toLowerCase():'';
const validEmail=email=>email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

async function passwordHash(password){
  const salt=randomBytes(16).toString('hex');
  return salt+':'+(await derive(password,salt,64)).toString('hex');
}

export function createAuth(db,prefix,transaction,secure,fail){
  const users=prefix+'app_user';
  const sessions=prefix+'app_session';
  const attempts=prefix+'app_login_attempt';
  const validatePassword=password=>{
    if(typeof password!=='string' || password.length<8 || password.length>128)throw fail(400,'Use uma senha entre 8 e 128 caracteres.');
  };
  const cookie=(token,age)=>`${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure?'; Secure':''}`;
  const tokenFrom=req=>req.headers.cookie?.match(/(?:^|;\s*)mr_agua_session=([0-9a-f]{64})(?:;|$)/)?.[1];
  async function add(email,password,role){
    email=emailAddress(email);
    if(!validEmail(email))throw fail(400,'Informe um e-mail válido.');
    validatePassword(password);
    const {rows:[user]}=await db.query(`INSERT INTO ${users}(id,email,password,role)
      VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id,email,role`,
      [randomUUID(),email,await passwordHash(password),role]);
    if(!user)throw fail(409,'Já existe um usuário com este e-mail.');
    return user;
  }
  return {
    async initialize(tx){
      await tx.query(`CREATE TABLE IF NOT EXISTS ${users} (
        id uuid PRIMARY KEY,email text UNIQUE NOT NULL,password text NOT NULL,
        role text NOT NULL CHECK(role IN ('owner','operator'))
      )`);
      await tx.query(`CREATE UNIQUE INDEX IF NOT EXISTS app_single_owner ON ${users}(role) WHERE role='owner'`);
      await tx.query(`CREATE TABLE IF NOT EXISTS ${sessions} (
        token text PRIMARY KEY,user_id uuid NOT NULL REFERENCES ${users}(id) ON DELETE CASCADE,
        expires timestamptz NOT NULL
      )`);
      await tx.query(`CREATE TABLE IF NOT EXISTS ${attempts} (
        email text PRIMARY KEY, since timestamptz NOT NULL, count integer NOT NULL
      )`);
    },
    add,
    async login(req,res,{email,password}){
      email=emailAddress(email);
      if(!validEmail(email) || typeof password!=='string' || password.length>128)throw fail(401,'E-mail ou senha inválidos.');
      const {rows:[attempt]}=await db.query(`INSERT INTO ${attempts} AS attempt(email,since,count) VALUES($1,now(),1)
        ON CONFLICT(email) DO UPDATE SET count=CASE WHEN attempt.since<now()-interval '15 minutes' THEN 1 ELSE attempt.count+1 END,
        since=CASE WHEN attempt.since<now()-interval '15 minutes' THEN now() ELSE attempt.since END
        RETURNING count`,[email]);
      if(attempt.count>8)throw fail(429,'Muitas tentativas. Aguarde 15 minutos.');
      const {rows:[user]}=await db.query(`SELECT * FROM ${users} WHERE email=$1`,[email]);
      const [salt,hash]=user?.password.split(':')??['0'.repeat(32),'0'.repeat(128)];
      const supplied=await derive(password,salt,64);
      if(!user || !timingSafeEqual(supplied,Buffer.from(hash,'hex')))throw fail(401,'E-mail ou senha inválidos.');
      const token=randomBytes(32).toString('hex');
      await transaction(async tx=>{
        const {rows}=await tx.query(`SELECT id FROM ${users} WHERE id=$1 AND password=$2 FOR SHARE`,[user.id,user.password]);
        if(!rows.length)throw fail(401,'Entre novamente com a senha atual.');
        await tx.query(`INSERT INTO ${sessions}(token,user_id,expires) VALUES($1,$2,now()+interval '7 days')`,[digest(token),user.id]);
      });
      await db.query(`DELETE FROM ${attempts} WHERE email=$1 OR since<now()-interval '1 day'`,[email]);
      res.setHeader('Set-Cookie',cookie(token,lifetime));
      return {id:user.id,email:user.email,role:user.role};
    },
    async session(req){
      const token=tokenFrom(req);
      if(!token)return null;
      const {rows:[user]}=await db.query(`SELECT u.id,u.email,u.role FROM ${sessions} s JOIN ${users} u ON u.id=s.user_id
        WHERE s.token=$1 AND s.expires>now()`,[digest(token)]);
      return user;
    },
    async logout(req,res){
      const token=tokenFrom(req);
      if(token)await db.query(`DELETE FROM ${sessions} WHERE token=$1`,[digest(token)]);
      res.setHeader('Set-Cookie',cookie('',0));
    },
    async manage(req,res,actor,data){
      if(data.action==='password'){
        validatePassword(data.password);
        const hash=await passwordHash(data.password);
        const current=tokenFrom(req);
        await transaction(async tx=>{
          const result=await tx.query(`UPDATE ${users} SET password=$1 WHERE id=$2 RETURNING id`,[hash,data.id]);
          if(!result.rows.length)throw fail(404,'Usuário indisponível.');
          await tx.query(`DELETE FROM ${sessions} WHERE user_id=$1 AND token<>$2`,
            [data.id,actor.id===data.id && current?digest(current):'']);
        });
        return {};
      }
      if(data.action==='create')return add(data.email,data.password,'operator');
      if(data.action==='delete'){
        const result=await db.query(`DELETE FROM ${users} WHERE id=$1 AND id<>$2 RETURNING id`,[data.id,actor.id]);
        if(!result.rows.length)throw fail(404,'Usuário indisponível para exclusão.');
        return {};
      }
      if(data.action==='list')return (await db.query(`SELECT id,email,role FROM ${users} ORDER BY role DESC,email`)).rows;
      throw fail(400,'Ação inválida.');
    }
  };
}
