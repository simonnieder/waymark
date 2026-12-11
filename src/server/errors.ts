import { Schema } from "effect"

/**
 * Domain and infrastructure errors. Each carries a human-readable `message`.
 * Tags are namespaced (`Planner.TaskNotFound`); the HTTP and MCP boundaries send
 * the short name (`TaskNotFound`) on the wire via `wireTag`.
 */

export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()("Planner.TaskNotFound", {
  id: Schema.String,
  message: Schema.String,
}) {
  static of = (id: string) => new TaskNotFound({ id, message: `No task with id "${id}"` })
}

export class QuestNotFound extends Schema.TaggedError<QuestNotFound>()("Planner.QuestNotFound", {
  id: Schema.String,
  message: Schema.String,
}) {
  static of = (id: string) => new QuestNotFound({ id, message: `No quest with id "${id}"` })
}

export class EntryNotFound extends Schema.TaggedError<EntryNotFound>()("Planner.EntryNotFound", {
  id: Schema.String,
  message: Schema.String,
}) {
  static of = (id: string) => new EntryNotFound({ id, message: `No time entry with id "${id}"` })
}

export class InvalidTime extends Schema.TaggedError<InvalidTime>()("Planner.InvalidTime", { message: Schema.String }) {}

export class InvalidCommand extends Schema.TaggedError<InvalidCommand>()("Planner.InvalidCommand", {
  message: Schema.String,
}) {}

export class NothingToUndo extends Schema.TaggedError<NothingToUndo>()("Planner.NothingToUndo", {
  message: Schema.String,
}) {
  static make = () => new NothingToUndo({ message: "Nothing to undo" })
}

export class NoTimerRunning extends Schema.TaggedError<NoTimerRunning>()("Planner.NoTimerRunning", {
  message: Schema.String,
}) {
  static make = () => new NoTimerRunning({ message: "No timer is running" })
}

/** The command JSON did not match the Command schema. */
export class DecodeError extends Schema.TaggedError<DecodeError>()("Planner.DecodeError", { message: Schema.String }) {}

/** Reading or writing the workspace file failed. */
export class StorageError extends Schema.TaggedError<StorageError>()("WorkspaceStore.StorageError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export type DomainError =
  | TaskNotFound
  | QuestNotFound
  | EntryNotFound
  | InvalidTime
  | InvalidCommand
  | NoTimerRunning

export type PlannerError = DomainError | NothingToUndo | StorageError

/** The error name clients see: the tag without its module prefix (`Planner.TaskNotFound` → `TaskNotFound`). */
export const wireTag = (tag: string) => tag.slice(tag.lastIndexOf(".") + 1)
