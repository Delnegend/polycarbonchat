import type { HostToWebview, WebviewToHost } from "@shared/protocol";

/** Sends the chat a message, as the extension host does. */
export type Emit = (message: HostToWebview) => void;

/** Answers the messages of one part of the fake host. False when the message is not its to answer. */
export type Handler = (message: WebviewToHost) => boolean;
