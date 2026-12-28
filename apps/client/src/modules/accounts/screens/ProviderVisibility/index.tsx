import type { ScrollBoxRenderable } from '@opentui/core';
import { useKeyboard, useTerminalDimensions } from '@opentui/react';
import { useEffect, useRef, useState } from 'react';
import type { HiddenProviderRow } from '@/modules/accounts/app/services/ProviderVisibilityService';
import { Dialog } from '@/shared/components/Dialog';
import { KeyHint } from '@/shared/components/KeyHint';
import { useError } from '@/shared/error/useError';
import { useApp } from '@/shared/stores/app';
import { Hex } from '@/shared/theme/glyphs';

const DialogWidth = 54;
const DialogChrome = 11;
const HeadingHeight = 1;
const NameWidth = 14;

type ProviderRowProps = { row: HiddenProviderRow; isCurrent: boolean; onToggle(): Promise<void> };

function ProviderRow({ row, isCurrent, onToggle }: ProviderRowProps) {
  const colors = useApp((state) => state.colors);
  const error = useError();
  const isShown = !row.isHidden;
  const status = row.isHidden ? 'hidden' : row.seat.headline;
  const shownLabelColor = isCurrent ? colors.accentBright : colors.text;
  const hiddenLabelColor = isCurrent ? colors.muted : colors.faint;
  const labelColor = isShown ? shownLabelColor : hiddenLabelColor;
  const statusColor = isCurrent || (isShown && row.seat.isSignedIn) ? colors.muted : colors.faint;

  return (
    <box
      id={`provider:${row.seat.key}`}
      flexDirection="row"
      flexShrink={0}
      backgroundColor={isCurrent ? colors.selection : undefined}
      onMouseDown={error.handle(onToggle)}
    >
      <text fg={colors.accent} flexShrink={0}>
        {isCurrent ? '▸ ' : '  '}
      </text>
      <text fg={isShown ? colors.accent : colors.faint} flexShrink={0}>
        {`${isShown ? Hex.filled : Hex.hollow} `}
      </text>
      <text fg={labelColor} flexShrink={0}>
        {row.seat.label.padEnd(NameWidth)}
      </text>
      <text fg={statusColor} flexGrow={1} flexShrink={1} wrapMode="none" truncate>
        {`  ${status}`}
      </text>
    </box>
  );
}

export function ProviderVisibility() {
  const { height } = useTerminalDimensions();
  const colors = useApp((state) => state.colors);
  const machine = useApp((state) => state.hiddenProviderMachine);
  const groups = useApp((state) => state.hiddenProviderGroups);
  const rows = useApp((state) => state.hiddenProviderRows);
  const cursor = useApp((state) => state.hiddenProvidersCursor);
  const moveHiddenProvidersCursor = useApp((state) => state.moveHiddenProvidersCursor);
  const toggleHiddenProviderAt = useApp((state) => state.toggleHiddenProviderAt);
  const showAllProvidersOnModalMachine = useApp((state) => state.showAllProvidersOnModalMachine);
  const closeHiddenProviders = useApp((state) => state.closeHiddenProviders);
  const [keyMoves, setKeyMoves] = useState(0);
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const error = useError();
  const clampedCursor = Math.min(cursor, Math.max(rows.length - 1, 0));
  const current = rows[clampedCursor];
  const currentId = current ? `provider:${current.seat.key}` : undefined;
  const totalLines = rows.length + Math.max(groups.length * 2 - 1, 0);
  const listHeight = Math.min(totalLines, Math.max(height - DialogChrome, 4));

  async function onToggleClick() {
    await toggleHiddenProviderAt();
  }

  function onMove(step: number) {
    moveHiddenProvidersCursor(step);
    setKeyMoves((count) => count + 1);
  }

  useKeyboard((key) => {
    if (key.name === 'down' || key.name === 'j') onMove(1);
    else if (key.name === 'up' || key.name === 'k') onMove(-1);
    else if (key.name === 'space') void error.handle(toggleHiddenProviderAt)();
    else if (key.name === 'a') void error.handle(showAllProvidersOnModalMachine)();
    else if (key.name === 'escape' || key.name === 'return' || key.name === 'f') closeHiddenProviders();
  });

  useEffect(() => {
    if (currentId) scrollRef.current?.scrollChildIntoView(currentId);
  }, [currentId]);

  useEffect(() => {
    if (currentId) scrollRef.current?.scrollChildIntoView(currentId, { inset: HeadingHeight });
  }, [keyMoves]);

  if (!machine) return undefined;

  return (
    <Dialog title={`providers on ${machine.name}`} width={DialogWidth}>
      <text fg={colors.muted}>Only the comb hides them. Logins stay intact.</text>
      <scrollbox ref={scrollRef} height={listHeight} marginTop={1}>
        {groups.map(({ account, rows: accountRows }, groupIndex) => (
          <box key={account.key} flexDirection="column" flexShrink={0} marginTop={groupIndex === 0 ? 0 : 1}>
            <text>
              <b fg={account.isPersonal ? colors.text : colors.accent}>{account.displayName}</b>
              {account.isPersonal && <span fg={colors.faint}> base</span>}
            </text>
            {accountRows.map((row) => (
              <ProviderRow
                key={row.seat.key}
                row={row}
                isCurrent={row.index === clampedCursor}
                onToggle={() => toggleHiddenProviderAt(row.index)}
              />
            ))}
          </box>
        ))}
      </scrollbox>
      <box flexDirection="row" marginTop={1}>
        <KeyHint keys="↑↓" label="move" />
        <KeyHint keys="space" label="toggle" onPress={error.handle(onToggleClick)} />
        <KeyHint keys="a" label="show all" onPress={error.handle(showAllProvidersOnModalMachine)} />
        <KeyHint keys="esc" label="done" onPress={closeHiddenProviders} />
      </box>
    </Dialog>
  );
}
