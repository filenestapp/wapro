import React, { useEffect, useRef } from 'react';
import { Alert, Button, InputNumber } from 'antd';
import type { SubscriptionSnapshot } from '../services/api';
import { useFormat, useT } from '../i18n/useT';
import {
  BUSINESS_SEATS, EXTRA_SEAT_AMOUNTS, EXTRA_SEAT_PRICE, MAX_BUSINESS_SEATS, seatChange, seenSubscription, storageSize, type SeenSubscription,
} from '../config/billingPlans';

interface SeatCountProps {
  subscription: SubscriptionSnapshot;
  // Undefined: not touched yet. Null: emptied to type another number.
  input: number | null | undefined;
  onInput: (input: number | null) => void;
  loading: boolean;
  disabled: boolean;
  // The last refusal: the button was disabled meanwhile, so the focus goes to the input.
  refused: unknown;
  onConfirm: (seats: number, seen: SeenSubscription) => void;
}

/** The total number of seats of a Business plan: more are bought, fewer end with the period. */
const SeatCount: React.FC<SeatCountProps> = ({ subscription, input, onInput, loading, disabled, refused, onConfirm }) => {
  const inputRef = useRef<React.ComponentRef<typeof InputNumber>>(null);
  useEffect(() => { if (refused) inputRef.current?.focus(); }, [refused]);
  const t = useT();
  const format = useFormat();
  const { shown, valid, seats, added, interval, price, newPrice, today, until, ends } = seatChange(subscription, input);
  const extra = subscription.seatsUsed - seats;

  const dollars = (amount: number) => `$${format.number(amount)}`;
  const perPeriod = (amount: number) => t(interval === 'year' ? 'billing.price.year' : 'billing.price.month', { price: dollars(amount) });
  const later = added > 0 ? t('billing.seats.later')
    : until ? t('billing.seats.from', { date: format.date(until) }) : t('billing.seats.fromNext');

  return (
    <div className="portal-seat-count">
      <div className="portal-billing-seats">
        <span>{t('billing.seats.total')}</span>
        {/* Without min and max the input reports every number, so the page never shows another one than the button uses. */}
        <InputNumber
          ref={inputRef}
          precision={0}
          status={shown !== null && !valid ? 'error' : undefined}
          aria-label={t('billing.seats.total')}
          aria-describedby="seat-count-range"
          value={shown}
          onChange={onInput}
        />
        <span id="seat-count-range" className="portal-record__meta">
          {t('billing.seats.range', {
            min: BUSINESS_SEATS, max: MAX_BUSINESS_SEATS, current: subscription.seatLimit, price: perPeriod(EXTRA_SEAT_PRICE[interval]),
          })}
        </span>
      </div>
      <div role="status" className="portal-seat-count__result">
        {added !== 0 && (
          <dl className="portal-seat-count__lines">
            <div>
              <dt>{t('billing.seats.total')}</dt>
              <dd>{format.number(subscription.seatLimit)} → {format.number(seats)}</dd>
            </div>
            {added > 0 && (
              <div>
                <dt>{until ? t('billing.seats.today', { date: format.date(until) }) : t('billing.seats.todayOnly')}</dt>
                <dd><strong>{today === null ? t('billing.seats.onStripe') : t('billing.seats.about', { price: dollars(today) })}</strong></dd>
              </div>
            )}
            {!ends && (
              <div>
                <dt>{later}</dt>
                <dd>{perPeriod(price)} → {perPeriod(newPrice)}</dd>
              </div>
            )}
          </dl>
        )}
        {ends && until && <p className="portal-record__meta">{t('billing.seats.ends', { date: format.date(until) })}</p>}
        {added < 0 && extra > 0 && (
          <Alert type="warning" showIcon message={t('billing.seats.over', { used: subscription.seatsUsed, extra })} />
        )}
      </div>
      <p className="portal-record__meta">
        {t('billing.seats.help', {
          credits: format.number(EXTRA_SEAT_AMOUNTS.aiCreditsMonthly),
          storage: storageSize(EXTRA_SEAT_AMOUNTS.storageMb, format.number),
        })}
      </p>
      <Button
        type="primary"
        onClick={() => onConfirm(seats, seenSubscription(subscription, until))}
        loading={loading}
        disabled={disabled || !valid || added === 0}
      >
        {added > 0 ? t('billing.seats.buy', { count: added })
          : added < 0 ? t('billing.seats.reduce', { count: -added }) : t('billing.seats.choose')}
      </Button>
    </div>
  );
};

export default SeatCount;
