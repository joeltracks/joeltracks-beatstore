create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('jt-scheduled-beats','* * * * *','select jt_private.release_due()');
select cron.schedule('jt-cart-reminders','*/5 * * * *','select jt_private.dispatch_carts()');
