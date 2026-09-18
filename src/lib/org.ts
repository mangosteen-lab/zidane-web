/**
 * Organizations, shared rooms, and who the signed-in person is.
 *
 * The control plane decides every rule here — one organization each, approval before
 * access, only an agent's owner brings it into a room. What this module holds is the
 * shapes those answers come in, and the few things the console derives from them.
 */

import { useEffect, useState } from "react";
import { api } from "./api";
import type { AgentIcon } from "./agentIcon";

export type Me = { user_id: string; email: string; display_name: string; created: number };

export type Org = { org_id: string; name: string; created: number };
export type OrgRole = "admin" | "member";
export type Membership = { role: OrgRole; status: "active" | "pending"; created: number; joined?: number | null };
export type MyOrg = { org: Org | null; membership: Membership | null };
export type OrgMember = {
  user_id: string; display_name: string; role: OrgRole; status: "active" | "pending";
  created: number; joined?: number | null;
};
export type OrgInvite = {
  invite_id: string; created: number; expires: number;
  created_by: { user_id: string; display_name: string };
};

export type RoomMember = {
  user_id: string; display_name: string; is_owner: boolean;
  /** What they are in the organization, which is what a room can say about a person. */
  role?: "admin" | "member";
};
export type RoomAgent = {
  agent_id: string; name: string; description: string; icon?: AgentIcon | null; online: boolean;
  owner: { user_id: string; display_name: string }; added_by: string;
};
export type RoomDetail = {
  room_id: string; name: string; is_default: boolean; org_id: string | null; owner_id: string;
  member_count: number; agent_ids: string[]; created: number;
  can_manage: boolean; members: RoomMember[]; agents: RoomAgent[];
};

export type ActivityItem = {
  delivery_id: string; room_id: string; room_name: string | null; room_visible: boolean;
  thread_id: string | null; text: string | null; status: string; created: number;
  source_agent_id: string | null;
  requested_by: { user_id: string; display_name: string; is_owner: boolean } | null;
};

/** The link an invite code is shared as: the console's own address, opened on the join page. */
export function inviteLink(code: string, where: Pick<Location, "origin" | "pathname"> = location): string {
  return `${where.origin}${where.pathname}#join/${encodeURIComponent(code)}`;
}

/**
 * The code inside whatever somebody pasted: a whole invite link, or the code alone.
 *
 * A link that travelled through chat or mail comes back wrapped in angle brackets, with
 * a trailing full stop, or as just the tail somebody retyped — so the code is taken from
 * the last `join/` segment and stripped of anything that is not part of one.
 */
export function inviteCode(input: string): string {
  const text = input.trim().replace(/^[<(\[]+|[>)\].,;'"]+$/g, "");
  const tail = text.includes("join/") ? text.slice(text.lastIndexOf("join/") + 5) : text;
  try { return decodeURIComponent(tail).trim(); } catch { return tail.trim(); }
}

/** Whether somebody is fully in an organization, rather than outside it or waiting. */
export function isActiveMember(mine: MyOrg | null): boolean {
  return Boolean(mine?.org && mine.membership?.status === "active");
}

/** What to call the author of a message: "You" for the reader, their name for anybody else. */
export function personLabel(authorId: string, authorName: string | null | undefined, me: string | undefined): string {
  // No id is a message still on its way from this browser; no name is one from before
  // names were recorded, when only the account's owner could write anything.
  if (!authorId || authorId === me || !authorName) return "You";
  return authorName;
}

let mePromise: Promise<Me> | null = null;

/**
 * The signed-in person, fetched once per tab.
 *
 * Every stream asks who "You" is; the answer does not change while the page is open, so
 * one request serves them all. A failure is forgotten so the next caller tries again.
 */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let live = true;
    if (!mePromise) mePromise = api.get<Me>("/users/me").catch((error) => { mePromise = null; throw error; });
    mePromise.then((value) => { if (live) setMe(value); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return me;
}

/** Forget the cached person — after a sign-out, or once they rename themselves. */
export function forgetMe(): void { mePromise = null; }
