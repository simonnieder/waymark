import { toDay } from "../../shared/dates.ts"
import { useNow } from "./useNow.ts"

/** Today's local date, refreshed every minute so midnight rolls the UI over. */
export const useToday = () => toDay(new Date(useNow(60000)))
