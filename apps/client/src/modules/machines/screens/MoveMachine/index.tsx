import { useKeyboard } from '@opentui/react';
import { KeyHint } from '@/shared/components/KeyHint';
import { useError } from '@/shared/error/useError';
import { useApp } from '@/shared/stores/app';

export function MoveMachine({ isEnabled }: { isEnabled: boolean }) {
  const shiftMovingMachine = useApp((state) => state.shiftMovingMachine);
  const saveMachineMove = useApp((state) => state.saveMachineMove);
  const cancelMachineMove = useApp((state) => state.cancelMachineMove);
  const error = useError();

  useKeyboard((key) => {
    if (!isEnabled) return;
    if (key.name === 'up' || key.name === 'k') shiftMovingMachine(-1);
    else if (key.name === 'down' || key.name === 'j') shiftMovingMachine(1);
    else if (key.name === 'return' || (key.shift && key.name === 'm')) void error.handle(saveMachineMove)();
    else if (key.name === 'escape') cancelMachineMove();
  });

  return (
    <>
      <box position="absolute" left={0} top={0} right={0} bottom={1} />
      <box flexDirection="row" paddingX={2} flexShrink={0} height={1} overflow="hidden">
        <KeyHint keys="↑" label="move up" onPress={() => shiftMovingMachine(-1)} />
        <KeyHint keys="↓" label="move down" onPress={() => shiftMovingMachine(1)} />
        <KeyHint keys="enter" label="save" onPress={error.handle(saveMachineMove)} />
        <KeyHint keys="esc" label="cancel" onPress={cancelMachineMove} />
      </box>
    </>
  );
}
