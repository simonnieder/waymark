import { Data } from "effect"

/** Domain and infrastructure errors. Each carries a human-readable `message`. */

export class TaskNotFound extends Data.TaggedError("TaskNotFound")<{
  readonly id: string
  readonly message: string
}> {
  static of = (id: string) => new TaskNotFound({ id, message: `No task with id "${id}"` })
}

export class QuestNotFound extends Data.TaggedError("QuestNotFound")<{
  readonly id: string
  readonly message: string
}> {
  static of = (id: string) => new QuestNotFound({ id, message: `No quest with id "${id}"` })
}

export class EntryNotFound extends Data.TaggedError("EntryNotFound")<{
  readonly id: string
  readonly message: string
}> {
  static of = (id: string) => new EntryNotFound({ id, message: `No time entry with id "${id}"` })
}

export class InvalidTime extends Data.TaggedError("InvalidTime")<{ readonly message: string }> {}

export class InvalidCommand extends Data.TaggedError("InvalidCommand")<{ readonly message: string }> {}

export class NothingToUndo extends Data.TaggedError("NothingToUndo")<{ readonly message: string }> {
  static make = () => new NothingToUndo({ message: "Nothing to undo" })
}

export class NoTimerRunning extends Data.TaggedError("NoTimerRunning")<{ readonly message: string }> {
  static make = () => new NoTimerRunning({ message: "No timer is running" })
}

/** The command JSON did not match the Command schema. */
export class DecodeError extends Data.TaggedError("DecodeError")<{ readonly message: string }> {}

/** Reading or writing the workspace file failed. */
export class StorageError extends Data.TaggedError("StorageError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export type DomainError =
  | TaskNotFound
  | QuestNotFound
  | EntryNotFound
  | InvalidTime
  | InvalidCommand
  | NoTimerRunning

export type PlannerError = DomainError | NothingToUndo | StorageError
