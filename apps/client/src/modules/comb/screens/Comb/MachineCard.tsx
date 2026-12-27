import type { Machine } from '@/modules/comb/app/entities/Machine';
import { MachinePresence } from '@/modules/comb/app/enums/MachinePresence';
import { AccountCell } from '@/modules/comb/screens/Comb/AccountCell';
import { Spinner } from '@/shared/components/Spinner';
import { useApp } from '@/shared/stores/app';
import { Hex } from '@/shared/theme/glyphs';

export function MachineCard({ machine }: { machine: Machine }) {
  const colors = useApp((state) => state.colors);
  const accounts = useApp((state) => state.accounts).filter((account) => account.machineId === machine.id);
  const isActive = useApp((state) => state.selectedMachine?.id === machine.id);
  const isMoving = useApp((state) => state.machineMove?.machineId === machine.id);
  const place = useApp((state) => `${state.machines.indexOf(machine) + 1} of ${state.machines.length}`);
  const selectRow = useApp((state) => state.selectRow);
  const rowKey = `machine:${machine.id}`;
  const presenceMark = machine.isOnline ? Hex.filled : Hex.hollow;
  const mark = isMoving ? '↑↓' : presenceMark;
  const version = machine.versionLabel ? ` · ${machine.versionLabel}` : '';

  return (
    <box
      id={rowKey}
      flexDirection="column"
      flexShrink={0}
      marginBottom={1}
      paddingX={1}
      border
      borderStyle={isMoving ? 'double' : 'rounded'}
      borderColor={isActive ? colors.accent : colors.border}
      title={` ${mark} ${machine.name} · ${machine.where}${version}${isMoving ? ` · moving, ${place}` : ''} `}
      onMouseDown={() => accounts.length === 0 && selectRow(rowKey)}
    >
      {accounts.length > 0 ? (
        <box flexDirection="row" flexWrap="wrap" rowGap={1} columnGap={1}>
          {accounts.map((account) => (
            <AccountCell key={account.key} account={account} />
          ))}
        </box>
      ) : (
        <EmptyCard machine={machine} />
      )}
    </box>
  );
}

function EmptyCard({ machine }: { machine: Machine }) {
  const colors = useApp((state) => state.colors);

  if (machine.presence === MachinePresence.installing) return <Spinner label="moving in…" />;
  if (machine.presence === MachinePresence.connecting) return <Spinner label="reaching out…" />;
  return <text fg={colors.muted}>{machine.presenceLabel}</text>;
}
