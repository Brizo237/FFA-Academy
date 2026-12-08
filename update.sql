alter table users add column if not exists premium boolean not null default false;
alter table lessons add column if not exists premium boolean not null default false;
create table if not exists payments(ref text primary key,user_id int not null references users,provider text not null,amount int not null,token text,status text not null default 'PENDING',created timestamptz default now());
