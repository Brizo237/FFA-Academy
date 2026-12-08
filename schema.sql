create table users(id serial primary key,name text not null,email text unique not null,phone text,school text,
 password text not null,level text check(level in('OL','AL','TVEE')),role text not null default 'student' check(role in('student','teacher','admin')),
 approved boolean not null default false,student_id text unique);
create sequence student_no;
create table subjects(id serial primary key,name text not null,level text not null,teacher_id int references users);
create table enrolments(user_id int references users,subject_id int references subjects,primary key(user_id,subject_id));
create table lessons(id serial primary key,subject_id int not null references subjects,title text not null,body text);
create table completions(user_id int references users,lesson_id int references lessons,done_at timestamptz default now(),primary key(user_id,lesson_id));
create table classes(id serial primary key,subject_id int not null references subjects,title text not null,starts_at timestamptz not null,link text not null);
insert into subjects(name,level) values('Mathematics','OL'),('English Language','OL'),('Biology','OL'),('Pure Mathematics','AL'),('Physics','AL'),('Computer Science','AL'),('Accounting','TVEE');
