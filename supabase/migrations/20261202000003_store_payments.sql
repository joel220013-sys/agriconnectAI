-- Module 7: real (server-verified) sandbox payments for Agri Store orders.
-- Before this, "pay online" in the store was simulated in the browser only and the order kept no
-- payment status. Now it uses the same verified gateway flow as buyer wallet top-ups:
--   backend creates a payment order -> sandbox gateway pays -> backend checks the HMAC signature ->
--   public.mark_store_order_paid() (service role only) marks the order paid.

-- 1) payment status on orders: cod | pending | paid | refunded
alter table public.orders add column if not exists payment_status text not null default 'cod'
  check (payment_status in ('cod', 'pending', 'paid', 'refunded'));
update public.orders set payment_status = 'pending' where payment_method = 'sandbox' and payment_status = 'cod';

-- 2) payment orders can now pay a store order (payer = buyer_id column, i.e. the person paying)
alter table public.payment_orders add column if not exists purpose text not null default 'wallet_topup'
  check (purpose in ('wallet_topup', 'store_order'));
alter table public.payment_orders add column if not exists order_id uuid references public.orders (id) on delete set null;
alter table public.payment_orders drop constraint if exists payment_orders_amount_check;
alter table public.payment_orders add constraint payment_orders_amount_check check (
  (purpose = 'wallet_topup' and amount between 100 and 1000000)
  or (purpose = 'store_order' and amount > 0 and amount <= 1000000));
alter table public.payment_orders drop constraint if exists payment_orders_purpose_order_check;
alter table public.payment_orders add constraint payment_orders_purpose_order_check
  check ((purpose = 'store_order') = (order_id is not null));

-- 3) order rules enforced by the database
create or replace function private.tg_order_payment_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.payment_status := case when new.payment_method = 'sandbox' and new.total > 0 then 'pending'
                               when new.payment_method = 'sandbox' then 'paid'      -- fully covered by points/coupon
                               else 'cod' end;
    return new;
  end if;
  -- an online-payment order cannot be shipped before it is paid
  if new.status in ('shipped', 'delivered') and new.payment_status = 'pending' then
    raise exception 'Payment pending: this order cannot be shipped until it is paid';
  end if;
  -- cancelling a paid order records a refund (sandbox: no real money moves)
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.payment_status = 'paid' then
    new.payment_status := 'refunded';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_payment_rules on public.orders;
create trigger orders_payment_rules before insert or update on public.orders
  for each row execute function private.tg_order_payment_rules();

create or replace function private.tg_order_refund_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_status = 'refunded' and old.payment_status = 'paid' then
    perform private.notify(new.farmer_id, 'payment', 'Refund recorded',
      format('Order %s was cancelled; Rs %s refunded to your original payment method (sandbox).', new.order_no, new.total),
      jsonb_build_object('order_id', new.id));
    insert into public.order_events (order_id, status, note) values (new.id, 'cancelled', 'Refund recorded (sandbox)');
  end if;
  return null;
end;
$$;
drop trigger if exists orders_refund_notice on public.orders;
create trigger orders_refund_notice after update of payment_status on public.orders
  for each row execute function private.tg_order_refund_notice();

-- 4) mark a store order paid after the backend verified the gateway signature (service role only)
create or replace function public.mark_store_order_paid(p_payment_order_id uuid, p_provider_payment_id text)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare po public.payment_orders; ord public.orders;
begin
  select * into po from public.payment_orders where id = p_payment_order_id for update;
  if not found or po.purpose <> 'store_order' then raise exception 'Store payment not found'; end if;
  select * into ord from public.orders where id = po.order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if po.status = 'paid' then return ord; end if;                 -- idempotent: retries change nothing
  if ord.status = 'cancelled' then raise exception 'Order was cancelled'; end if;
  if ord.payment_status <> 'pending' then raise exception 'Order is not awaiting payment'; end if;
  if po.amount <> ord.total then raise exception 'Amount does not match the order'; end if;

  update public.payment_orders set status = 'paid', provider_payment_id = p_provider_payment_id, paid_at = now()
   where id = po.id;
  update public.orders set payment_status = 'paid', updated_at = now() where id = ord.id returning * into ord;
  insert into public.order_events (order_id, status, note)
  values (ord.id, ord.status, format('Payment received online (sandbox), ref %s', p_provider_payment_id));
  perform private.notify(ord.farmer_id, 'payment', 'Payment successful',
    format('Rs %s paid for order %s.', ord.total, ord.order_no), jsonb_build_object('order_id', ord.id));
  return ord;
end;
$$;
revoke execute on function public.mark_store_order_paid(uuid, text) from public, anon, authenticated;
-- (reading: the existing "own payments" policy already lets each payer see only their own payment orders)
