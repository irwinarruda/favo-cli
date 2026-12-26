import { memo } from 'react';
import type { Account } from '@/modules/comb/app/entities/Account';
import { SeatRow } from '@/modules/comb/screens/Comb/SeatRow';
import { useApp } from '@/shared/stores/app';
import { Hex } from '@/shared/theme/glyphs';

const CellWidth = 38;

export const AccountCell = memo(function AccountCell({ account }: { account: Account }) {
  const colors = useApp((state) => state.colors);
  const isAccountSelected = useApp((state) => state.selectedRow?.key === account.emptyRowKey);
  const canHideProviders = useApp((state) => !state.machinesWithoutHiddenProviders.includes(account.machineId));
  const selectRow = useApp((state) => state.selectRow);
  const openHiddenProviders = useApp((state) => state.openHiddenProviders);
  const visibleSeats = account.visibleSeats;
  const hiddenCount = account.hiddenSeats.length;
  const isAllHidden = visibleSeats.length === 0 && hiddenCount > 0;
  const showHeaderHidden = visibleSeats.length > 0 && hiddenCount > 0 && canHideProviders;

  function onHiddenBadgeClick() {
    openHiddenProviders(account);
  }

  function onHiddenRowClick() {
    if (isAccountSelected) openHiddenProviders(account);
    else selectRow(account.emptyRowKey);
  }

  return (
    <box flexDirection="column" width={CellWidth}>
      <box flexDirection="row" paddingLeft={1}>
        <text wrapMode="none" truncate flexShrink={1}>
          <b fg={account.isPersonal ? colors.text : colors.accent}>{account.displayName}</b>
          {account.isPersonal && <span fg={colors.faint}> base</span>}
        </text>
        {showHeaderHidden && (
          <box flexShrink={0} onMouseDown={onHiddenBadgeClick}>
            <text fg={colors.faint}>{` · ${hiddenCount} hidden`}</text>
          </box>
        )}
      </box>
      {visibleSeats.map((seat) => (
        <SeatRow key={seat.key} seat={seat} />
      ))}
      {isAllHidden && (
        <box
          id={account.emptyRowKey}
          flexDirection="row"
          backgroundColor={isAccountSelected ? colors.selection : undefined}
          onMouseDown={onHiddenRowClick}
        >
          <text fg={colors.accent} flexShrink={0}>
            {isAccountSelected ? '▸' : ' '}
          </text>
          <text
            fg={isAccountSelected ? colors.muted : colors.faint}
            flexGrow={1}
            flexShrink={1}
            wrapMode="none"
            truncate
          >
            {` ${Hex.hollow} ${hiddenCount} hidden · press f to show`}
          </text>
        </box>
      )}
    </box>
  );
});
