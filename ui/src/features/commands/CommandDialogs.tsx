import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import type { AgentOption, CommandAction, RewindPoint, SubcommandOption } from "../../shared";
import { Timestamp } from "../../components/Timestamp";
import type { CommandsController, Dialog } from "./useCommands";

/** Runs `action` for a dialog: reports a failure inside the dialog and closes it on success. */
function useDialogAction(controller: CommandsController) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const perform = async (action: CommandAction): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await controller.call(action);
      if (!outcome) return false;
      if (outcome.kind === "failed") setError(outcome.message);
      else if (outcome.kind === "ok") {
        void controller.reload();
        controller.closeDialog();
        return true;
      }
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, perform, setError };
}

function Failure({ message }: { message: string | null }) {
  return message ? (
    <Alert color="red" variant="light" radius="md" role="alert">
      {message}
    </Alert>
  ) : null;
}

function Actions({ children }: { children: ReactNode }) {
  return (
    <Group justify="flex-end" gap="xs" mt="xs">
      {children}
    </Group>
  );
}

function ClearBody({ controller }: { controller: CommandsController }) {
  const { error, busy, perform } = useDialogAction(controller);
  return (
    <Stack gap="sm">
      <Text size="sm">
        This removes every message from this session's history, here and in Copilot. It can't be
        undone.
      </Text>
      <Failure message={error} />
      <Actions>
        <Button variant="default" onClick={controller.closeDialog} disabled={busy}>
          Cancel
        </Button>
        <Button color="red" loading={busy} onClick={() => void perform({ type: "clear" })}>
          Clear conversation
        </Button>
      </Actions>
    </Stack>
  );
}

function RenameBody({ controller }: { controller: CommandsController }) {
  const { error, busy, perform } = useDialogAction(controller);
  const [name, setName] = useState("");
  const submit = () => {
    const input = name.trim();
    if (input) void perform({ type: "run", name: "rename", input });
  };
  return (
    <Stack gap="sm">
      <TextInput
        label="Session name"
        value={name}
        maxLength={100}
        data-autofocus
        onChange={(event) => setName(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
      />
      <Failure message={error} />
      <Actions>
        <Button variant="default" onClick={controller.closeDialog} disabled={busy}>
          Cancel
        </Button>
        <Button loading={busy} disabled={!name.trim()} onClick={submit}>
          Rename
        </Button>
      </Actions>
    </Stack>
  );
}

function AgentBody({ controller }: { controller: CommandsController }) {
  const { error, busy, perform, setError } = useDialogAction(controller);
  const { call } = controller;
  const [state, setState] = useState<
    { loading: true } | { loading: false; current: string | null; agents: AgentOption[] }
  >({ loading: true });
  useEffect(() => {
    let live = true;
    void call({ type: "agents" }, false).then((outcome) => {
      if (!live) return;
      if (outcome?.kind === "ok" && outcome.result.kind === "agents") {
        setState({
          loading: false,
          current: outcome.result.current,
          agents: outcome.result.agents,
        });
      } else {
        setError(outcome?.kind === "failed" ? outcome.message : "Couldn't list the agents.");
        setState({ loading: false, current: null, agents: [] });
      }
    });
    return () => {
      live = false;
    };
  }, [call, setError]);
  if (state.loading) return <Loader size="sm" aria-label="Loading agents" />;
  return (
    <Stack gap="xs">
      <Failure message={error} />
      <NavLink
        label="Default agent"
        description="Copilot's standard behavior"
        active={state.current === null}
        disabled={busy}
        onClick={() => void perform({ type: "agent", name: null })}
      />
      {state.agents.map((agent) => (
        <NavLink
          key={agent.name}
          label={agent.displayName}
          description={agent.description}
          active={state.current === agent.name}
          disabled={busy}
          onClick={() => void perform({ type: "agent", name: agent.name })}
        />
      ))}
      {state.agents.length === 0 && !error && (
        <Text size="sm" c="dimmed">
          No custom agents are defined for this session.
        </Text>
      )}
    </Stack>
  );
}

function RewindBody({ controller }: { controller: CommandsController }) {
  const { error, busy, perform, setError } = useDialogAction(controller);
  const { call } = controller;
  const [points, setPoints] = useState<{ tracking: boolean; list: RewindPoint[] } | null>(null);
  const [chosen, setChosen] = useState<RewindPoint | null>(null);
  const [files, setFiles] = useState(false);
  useEffect(() => {
    let live = true;
    void call({ type: "rewind-points" }, false).then((outcome) => {
      if (!live) return;
      if (outcome?.kind === "ok" && outcome.result.kind === "rewind-points") {
        setPoints({ tracking: outcome.result.tracking, list: outcome.result.points.toReversed() });
      } else {
        setError(outcome?.kind === "failed" ? outcome.message : "Couldn't list the messages.");
        setPoints({ tracking: false, list: [] });
      }
    });
    return () => {
      live = false;
    };
  }, [call, setError]);
  if (!points) return <Loader size="sm" aria-label="Loading messages" />;
  if (chosen) {
    return (
      <Stack gap="sm">
        <Text size="sm">
          Go back to before this message? It and everything after it is removed from the
          conversation. This can't be undone.
        </Text>
        <Text size="sm" fs="italic" lineClamp={3}>
          “{chosen.text}”
        </Text>
        {points.tracking && chosen.fileCount > 0 && (
          <Switch
            checked={files}
            onChange={(event) => setFiles(event.currentTarget.checked)}
            label={`Also restore the ${chosen.fileCount} file${chosen.fileCount === 1 ? "" : "s"} changed since`}
            description="Files go back to how they were before this message."
          />
        )}
        <Failure message={error} />
        <Actions>
          <Button variant="default" disabled={busy} onClick={() => setChosen(null)}>
            Back
          </Button>
          <Button
            color="red"
            loading={busy}
            onClick={() =>
              void perform({
                type: "rewind",
                eventId: chosen.eventId,
                files: files && points.tracking && chosen.fileCount > 0,
              })
            }
          >
            Rewind
          </Button>
        </Actions>
      </Stack>
    );
  }
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        Pick the message to go back to.
      </Text>
      <Failure message={error} />
      <ScrollArea.Autosize mah={360} type="auto">
        {points.list.map((point) => (
          <NavLink
            key={point.eventId}
            label={
              <Text size="sm" lineClamp={2}>
                {point.text}
              </Text>
            }
            description={point.timestamp ? <Timestamp value={point.timestamp} /> : undefined}
            onClick={() => setChosen(point)}
          />
        ))}
      </ScrollArea.Autosize>
      {points.list.length === 0 && !error && (
        <Text size="sm" c="dimmed">
          There are no earlier messages to go back to.
        </Text>
      )}
    </Stack>
  );
}

function ChooseBody({
  controller,
  dialog,
}: {
  controller: CommandsController;
  dialog: Extract<Dialog, { type: "choose" }>;
}) {
  const { error, busy, perform } = useDialogAction(controller);
  const pick = (option: SubcommandOption) =>
    void perform({ type: "run", name: dialog.command, input: option.name });
  return (
    <Stack gap="xs">
      <Failure message={error} />
      <ScrollArea.Autosize mah={360} type="auto">
        {dialog.options.map((option) => (
          <NavLink
            key={option.name}
            label={option.name}
            description={option.description}
            disabled={busy}
            onClick={() => pick(option)}
          />
        ))}
      </ScrollArea.Autosize>
    </Stack>
  );
}

const TITLES: Record<Dialog["type"], string> = {
  clear: "Clear the conversation?",
  rename: "Rename session",
  rewind: "Rewind the conversation",
  agent: "Choose an agent",
  choose: "Choose",
};

/** The dialogs behind the commands that need a choice or a confirmation (Mantine modals). */
export function CommandDialogs({ controller }: { controller: CommandsController }) {
  const { dialog, closeDialog } = controller;
  return (
    <Modal
      opened={dialog !== null}
      onClose={closeDialog}
      title={dialog?.type === "choose" ? dialog.title : dialog ? TITLES[dialog.type] : ""}
      centered
      size="md"
      radius="lg"
    >
      {dialog?.type === "clear" && <ClearBody controller={controller} />}
      {dialog?.type === "rename" && <RenameBody controller={controller} />}
      {dialog?.type === "agent" && <AgentBody controller={controller} />}
      {dialog?.type === "rewind" && <RewindBody controller={controller} />}
      {dialog?.type === "choose" && <ChooseBody controller={controller} dialog={dialog} />}
    </Modal>
  );
}
