import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button } from 'antd';
import apiService, { ApiError, type SeatInvitation } from '../services/api';
import { useT } from '../i18n/useT';
import { daysLeft } from '../utils/seats';
import DataTableFrame from './portal/DataTableFrame';
import RowActions from './portal/RowActions';
import StatusBadge from './portal/StatusBadge';

interface OpenInvitationsProps<U> {
  canWithdraw: boolean;
  /** The users of the page. The invitations are read again whenever these are. */
  users: U[];
  nameOf: (user: U) => string;
}

/** The open invitations of a workspace without the seats page. Shows nothing when there are none. */
const OpenInvitations = <U extends { id: number }>({ canWithdraw, users, nameOf }: OpenInvitationsProps<U>) => {
  const t = useT();
  const { message } = App.useApp();
  const [invitations, setInvitations] = useState<SeatInvitation[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // State is one render late: a second click must not send twice.
  const busyRef = useRef(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const current = ++latest.current;
    try {
      const all = await apiService.getSeatInvitations();
      if (current !== latest.current) return;
      setInvitations(all.filter(invitation => !invitation.expired));
      setFailed(false);
    } catch {
      if (current === latest.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    return () => { latest.current += 1; };
  }, [load, users]);

  const withdraw = async (id: number) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await apiService.withdrawSeatInvitation(id);
      message.success(t('seats.withdrawn'));
    } catch (error) {
      message.error(t(error instanceof ApiError && error.status === 404 ? 'seats.error.changed' : 'seats.failed'));
    } finally {
      busyRef.current = false;
      setBusy(false);
      load();
    }
  };

  const renderPerson = ({ email, seatId }: SeatInvitation) => {
    const from = users.find(user => user.id === seatId);
    return (
      <span className="portal-record__text">
        <span className="portal-record__title">{email}</span>
        {from && <span className="portal-record__meta">{t('seats.takesOver', { name: nameOf(from) })}</span>}
      </span>
    );
  };

  const renderStatus = ({ expiresAt }: SeatInvitation) => (
    <StatusBadge label={t('seats.status.invited', { days: daysLeft(expiresAt) })} tone="warning" />
  );

  const renderActions = ({ id, email, seatId }: SeatInvitation) => canWithdraw && (
    <RowActions
      name={email}
      actions={[{
        key: 'withdraw',
        label: t('seats.withdraw'),
        danger: true,
        disabled: busy,
        confirm: {
          title: t('seats.withdraw.title', { name: email }),
          description: t(seatId ? 'seats.withdraw.handover' : 'seats.withdraw.help'),
        },
        onClick: () => withdraw(id),
      }]}
    />
  );

  return (
    <>
      {failed && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('seats.open.loadFailed')}
          action={<Button size="small" onClick={load}>{t('common.retry')}</Button>}
        />
      )}
      {invitations.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <DataTableFrame<SeatInvitation>
            rowKey="id"
            columns={[
              { title: t('seats.open'), key: 'person', render: (_, invitation) => renderPerson(invitation) },
              { title: t('common.status'), key: 'status', render: (_, invitation) => renderStatus(invitation) },
              ...(canWithdraw ? [{
                title: t('common.actions'), key: 'actions', width: 140, render: (_: unknown, invitation: SeatInvitation) => renderActions(invitation),
              }] : []),
            ]}
            dataSource={invitations}
            pagination={false}
            sticky={false}
            mobileCard={invitation => (
              <>
                <div className="portal-card-row">{renderPerson(invitation)}{renderStatus(invitation)}</div>
                {canWithdraw && <div className="portal-card-row"><span className="portal-record__meta">{t('seats.open')}</span>{renderActions(invitation)}</div>}
              </>
            )}
          />
        </div>
      )}
    </>
  );
};

export default OpenInvitations;
