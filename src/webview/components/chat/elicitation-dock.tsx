import { ExternalLinkIcon, MessageCircleQuestionIcon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";
import { actions } from "@/lib/store";
import { cn } from "@/lib/utils";
import {
  answersToContent,
  type ElicitationField,
  type ElicitationRequest,
} from "@shared/elicitation";
import type { SessionState } from "@shared/session";

import { Reveal, useHeld } from "./reveal";

type FormRequest = Extract<ElicitationRequest, { mode: "form" }>;
type UrlRequest = Extract<ElicitationRequest, { mode: "url" }>;

/** Sits above the composer while the agent waits for an answer to a question in the shape of a form. */
export function ElicitationDock({ session }: { session: SessionState }) {
  const current = session.elicitations[0];
  // The card slides away with its content still in it instead of emptying first.
  const request = useHeld(current);
  return (
    <Reveal show={!!current}>
      {request && (
        <ElicitationCard
          key={request.requestId}
          sessionId={session.id}
          request={request}
          more={session.elicitations.length - 1}
        />
      )}
    </Reveal>
  );
}

function ElicitationCard({
  sessionId,
  request,
  more,
}: {
  sessionId: string;
  request: ElicitationRequest;
  more: number;
}) {
  return (
    <div
      className="overflow-hidden rounded-xl bg-background shadow-raised"
      role="alertdialog"
      aria-label="The agent has a question"
    >
      <div className="flex items-start gap-2.5 px-3.5 pt-3 pb-2.5">
        <MessageCircleQuestionIcon className="mt-0.5 size-4 shrink-0 text-warn" />
        <div className="min-w-0 flex-1">
          <div className="text-ui font-medium">
            {(request.mode === "form" && request.title) || "The agent has a question"}
            {more > 0 && <span className="ml-2 font-normal text-faint">+{more} more</span>}
          </div>
          <div className="mt-0.5 text-ui break-words whitespace-pre-wrap text-muted-foreground">
            {request.message}
          </div>
          {request.mode === "form" && request.description && (
            <div className="mt-1 text-xs break-words whitespace-pre-wrap text-faint">
              {request.description}
            </div>
          )}
        </div>
        <Button
          variant="ghost"
          size="xs"
          onClick={() =>
            actions.respondElicitation(sessionId, request.requestId, { action: "decline" })
          }
        >
          Decline
        </Button>
      </div>
      {request.mode === "url" ? (
        <PageQuestion sessionId={sessionId} request={request} />
      ) : (
        <FormQuestion sessionId={sessionId} request={request} />
      )}
    </div>
  );
}

/** A question that points to a web page: it says where, and goes there only when the user chooses. */
function PageQuestion({ sessionId, request }: { sessionId: string; request: UrlRequest }) {
  let host = request.url;
  try {
    host = new URL(request.url).host;
  } catch {
    // The host checked the address already; this is only for showing it.
  }
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.5 pb-3">
      <Button
        size="sm"
        autoFocus
        onClick={() => actions.openElicitationUrl(sessionId, request.requestId)}
      >
        <ExternalLinkIcon /> Open {host}
      </Button>
      <span className="min-w-0 truncate text-xs text-faint" title={request.url}>
        {request.url}
      </span>
    </div>
  );
}

/** What the questionnaire needs to know of each field's choices. */
function choicesOf(field: ElicitationField): { value: string }[] | undefined {
  switch (field.kind) {
    case "choice":
    case "multi":
      return field.options.map(({ value }) => ({ value }));
    case "boolean":
      return [{ value: "true" }, { value: "false" }];
    default:
      return undefined;
  }
}

/** The kind of box a text-like field is typed into. */
function inputTypeOf(field: ElicitationField): "text" | "number" | "email" | "url" | "date" {
  if (field.kind === "number" || field.kind === "integer") return "number";
  if (field.kind === "text") {
    if (field.format === "email") return "email";
    if (field.format === "uri") return "url";
    if (field.format === "date") return "date";
  }
  return "text";
}

function FieldInput({ field }: { field: ElicitationField }) {
  const common = {
    "aria-label": field.title,
    placeholder:
      field.kind === "text" && field.format === "date-time" ? "2026-12-31T09:30:00Z" : undefined,
  };
  if (field.kind === "number" || field.kind === "integer") {
    return (
      <QuestionnaireInput
        {...common}
        type="number"
        step={field.kind === "integer" ? 1 : "any"}
        min={field.minimum}
        max={field.maximum}
        defaultValue={field.default}
      />
    );
  }
  if (field.kind === "text") {
    return (
      <QuestionnaireInput
        {...common}
        type={inputTypeOf(field)}
        minLength={field.minLength}
        maxLength={field.maxLength}
        defaultValue={field.default}
      />
    );
  }
  return null;
}

/** The box a question gives for typing an answer of one's own, if it has one. */
function customBoxOf(
  field: ElicitationField,
  fields: readonly ElicitationField[],
): (ElicitationField & { kind: "text" }) | undefined {
  if ((field.kind !== "choice" && field.kind !== "multi") || !field.custom) return undefined;
  return fields.find(
    (f): f is ElicitationField & { kind: "text" } => f.name === field.custom && f.kind === "text",
  );
}

function Choices({
  field,
  box,
}: {
  field: ElicitationField;
  box?: ElicitationField & { kind: "text" };
}) {
  if (field.kind === "boolean") {
    return (
      <QuestionnaireChoices>
        {(["true", "false"] as const).map((value) => (
          <QuestionnaireChoice
            key={value}
            value={value}
            defaultChecked={field.default === (value === "true")}
            className="min-h-9 py-2"
          >
            {value === "true" ? "Yes" : "No"}
          </QuestionnaireChoice>
        ))}
      </QuestionnaireChoices>
    );
  }
  if (field.kind === "choice" || field.kind === "multi") {
    const initial = field.kind === "choice" ? [field.default] : (field.default ?? []);
    return (
      <QuestionnaireChoices>
        {field.options.map((option) => (
          <QuestionnaireChoice
            key={option.value}
            value={option.value}
            defaultChecked={initial.includes(option.value)}
            className="min-h-9 py-2"
          >
            {option.title}
            {option.description && (
              <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>
            )}
          </QuestionnaireChoice>
        ))}
        {box && (
          // Typing here picks it: a single choice is let go of, and several choices are kept.
          <QuestionnaireInput
            aria-label={box.title}
            placeholder="Or type your own answer"
            defaultValue={box.default}
            maxLength={box.maxLength}
          />
        )}
      </QuestionnaireChoices>
    );
  }
  return <FieldInput field={field} />;
}

/** The questionnaire for a form: one question at a time, and the answers checked before they are sent. */
function FormQuestion({ sessionId, request }: { sessionId: string; request: FormRequest }) {
  const { fields } = request;
  // The box for typing one's own answer is part of its question, not a question of its own.
  const steps = fields.filter((f) => !(f.kind === "text" && f.customFor));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [item, setItem] = useState(steps[0]?.name);
  // Questions the user skipped. Anything typed in one before skipping it is not an answer.
  const skipped = useRef(new Set<string>());

  // A form with nothing to fill in is only a message to agree to.
  if (fields.length === 0) {
    return (
      <div className="flex px-3.5 pb-3">
        <Button
          size="sm"
          autoFocus
          onClick={() =>
            actions.respondElicitation(sessionId, request.requestId, {
              action: "accept",
              answers: {},
            })
          }
        >
          Continue
        </Button>
      </div>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const answers: Record<string, string | string[]> = {};
    for (const field of steps) {
      if (skipped.current.has(field.name)) continue;
      if (field.kind === "choice" || field.kind === "multi") {
        // What was typed in the question's own box comes back under the question's name too, with the picks: it is
        // whatever is not one of the options.
        const known = new Set(field.options.map((o) => o.value));
        const values = data.getAll(field.name).filter((v): v is string => typeof v === "string");
        const picks = values.filter((v) => known.has(v));
        const typed = values.find((v) => !known.has(v));
        if (field.kind === "multi") answers[field.name] = picks;
        else if (picks[0] !== undefined) answers[field.name] = picks[0];
        if (field.custom && typed !== undefined) answers[field.custom] = typed;
        continue;
      }
      const value = data.get(field.name);
      if (typeof value === "string") answers[field.name] = value;
    }
    const checked = answersToContent(fields, answers).errors;
    setErrors(checked);
    // Take the user to the first question that needs another look.
    const first = steps.find((f) => checked[f.name]);
    if (first) return setItem(first.name);
    actions.respondElicitation(sessionId, request.requestId, { action: "accept", answers });
  };

  return (
    <div className="px-3.5 pb-3">
      <Questionnaire
        noValidate
        item={item}
        onItemChange={setItem}
        items={steps.map((f) => ({ name: f.name, required: f.required, choices: choicesOf(f) }))}
        onSubmit={submit}
        className="gap-3"
      >
        <QuestionnaireProgress />
        {/* Only the question scrolls, when it is long and the window is short: the buttons stay in view. */}
        <div className="flex max-h-[min(40vh,22rem)] min-h-0 flex-col gap-3 overflow-y-auto px-0.5 py-0.5">
          {steps.map((field) => (
            <QuestionnaireItem
              key={field.name}
              name={field.name}
              required={field.required}
              multiple={field.kind === "multi"}
              invalid={!!errors[field.name]}
              onStatusChange={(status) => {
                if (status === "skipped") skipped.current.add(field.name);
                else skipped.current.delete(field.name);
              }}
              className="gap-2"
            >
              <QuestionnaireTitle
                className={cn("text-[13px] leading-snug", field.description && "mb-0")}
              >
                {field.title}
                {!field.required && <span className="ml-1.5 font-normal text-faint">optional</span>}
              </QuestionnaireTitle>
              {field.description && (
                <QuestionnaireDescription className="text-xs">
                  {field.description}
                </QuestionnaireDescription>
              )}
              <Choices field={field} box={customBoxOf(field, fields)} />
              <QuestionnaireError>{errors[field.name]}</QuestionnaireError>
            </QuestionnaireItem>
          ))}
        </div>
        <QuestionnaireActions>
          <QuestionnairePrevious size="sm" />
          <QuestionnaireSkip size="sm" />
          <QuestionnaireNext size="sm" />
          <QuestionnaireSubmit size="sm">Send</QuestionnaireSubmit>
        </QuestionnaireActions>
      </Questionnaire>
    </div>
  );
}
