/**
 * The organization, the invite link into it, the people and agents in a shared room, and
 * what an agent was asked there.
 *
 * Everything that decides who may do what lives on the control plane; these screens only
 * offer the actions it will accept, and show its refusal in its own words when it does not.
 */

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { AgentAvatar } from "../lib/agentIcon";
import { exactTime, formatAgo, formatDay, formatStamp, plural } from "../lib/format";
import {
  ActivityItem, MyOrg, OrgInvite, OrgMember, RoomDetail, inviteCode, inviteLink, isActiveMember, useMe,
} from "../lib/org";
import { CopyButton, MenuItem, OverflowMenu } from "./controls";
import { Icon } from "./icons";
import { useToast } from "./toast";
import {
  Avatar, Badge, Banner, Card, EmptyState, ErrorNotice, Modal, PageHeader, SectionHeader,
  SkeletonRows, Spinner, StatusBadge, errorMessage, useConfirm,
} from "./ui";

/** What an agent is, as far as these screens need to know. */
type OwnAgent = { agent_id: string; name: string; icon?: RoomDetail["agents"][number]["icon"] };

/**
 * The organization page: found one, wait to be let into one, or run the one you are in.
 */
export function Organization() {
  const [mine, setMine] = useState<MyOrg | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<MyOrg>("/org").then((result) => { setMine(result); setError(null); }).catch(setError);
  useEffect(() => { void load(); }, []);

  return <section className="page-wide">
    <PageHeader
      title="Organization"
      description="People who share rooms and bring their agents into them. You can belong to one organization at a time."
      actions={<button className="btn-secondary btn-icon" onClick={() => void load()} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>}
    />
    <ErrorNotice error={error} retry={() => void load()} title="Unable to load your organization." />
    {!mine ? <Card><SkeletonRows columns={1} rows={1} /></Card>
      : !mine.org ? <FoundOrganization created={load} />
      : mine.membership?.status === "pending" ? <PendingMembership mine={mine} withdrawn={load} />
      : <OrganizationAdmin mine={mine} changed={load} />}
  </section>;
}

function FoundOrganization({ created }: { created: () => void }) {
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.post("/orgs", { name: name.trim() });
      toast(<>Organization <b>{name.trim()}</b> created</>);
      created();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  // The hash router owns where the invite is read; this only puts the code in front of it.
  function open() { location.hash = `join/${encodeURIComponent(inviteCode(invite))}`; }

  return <Card>
    <SectionHeader
      title="You are not in an organization"
      description="Create one and you become its admin. To join somebody else's, open the invite link an admin shared with you."
    />
    <ErrorNotice error={error} />
    <div className="row">
      <input value={name} placeholder="Organization name" aria-label="Organization name" maxLength={120}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") void create(); }} />
      <button className="btn-primary" onClick={() => void create()} disabled={busy || !name.trim()}>
        {busy ? "Creating…" : "Create organization"}
      </button>
    </div>
    <hr />
    <p className="muted small">Been sent an invite? Open the link, or paste it here — the code alone works too, if the link came through mangled.</p>
    <div className="row">
      <input value={invite} placeholder="Invite link or code" aria-label="Invite link or code"
        onChange={(event) => setInvite(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && inviteCode(invite)) open(); }} />
      <button className="btn-secondary" onClick={open} disabled={!inviteCode(invite)}>Open invite</button>
    </div>
  </Card>;
}

function PendingMembership({ mine, withdrawn }: { mine: MyOrg; withdrawn: () => void }) {
  const me = useMe();
  const [error, setError] = useState<unknown>(null);
  const confirm = useConfirm(setError);
  return <Card>
    <SectionHeader
      title={<>Waiting to join {mine.org!.name}</>}
      description={<>You asked {formatAgo(mine.membership!.created)}. An admin has to approve the request before you can see its rooms.</>}
      actions={<button className="btn-secondary btn-sm" disabled={!me} onClick={() => confirm.ask({
        title: "Withdraw your request?", name: mine.org!.name, confirm: "Withdraw",
        blurb: "You can ask again with a valid invite link.",
        run: async () => { await api.del(`/org/members/${me!.user_id}`); withdrawn(); },
      })}>Withdraw request</button>}
    />
    <ErrorNotice error={error} />
    {confirm.dialog}
  </Card>;
}

function OrganizationAdmin({ mine, changed }: { mine: MyOrg; changed: () => void }) {
  const me = useMe();
  const admin = mine.membership?.role === "admin";
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [code, setCode] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(mine.org!.name);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  async function load() {
    try {
      const [memberResult, inviteResult] = await Promise.all([
        api.get<{items: OrgMember[]}>("/org/members"),
        admin ? api.get<{items: OrgInvite[]}>("/org/invites") : Promise.resolve({ items: [] }),
      ]);
      setMembers(memberResult.items);
      setInvites(inviteResult.items);
    } catch (exception) { setError(exception); }
  }
  // Requests arrive while an admin is looking at this page; nothing else would say so.
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [admin]);

  async function act(run: () => Promise<unknown>, done: string) {
    try { setError(null); await run(); toast(done); await load(); }
    catch (exception) { setError(exception); }
  }
  async function createInvite() {
    try {
      const result = await api.post<{code: string}>("/org/invites");
      setCode(result.code);
      await load();
    } catch (exception) { setError(exception); }
  }
  async function rename() {
    try { await api.patch("/org", { name }); setRenaming(false); changed(); toast("Organization renamed"); }
    catch (exception) { setError(exception); }
  }
  function remove(member: OrgMember) {
    const self = member.user_id === me?.user_id;
    confirm.ask({
      title: self ? "Leave this organization?" : member.status === "pending" ? "Reject this request?" : "Remove this member?",
      name: self ? mine.org!.name : member.display_name,
      confirm: self ? "Leave" : member.status === "pending" ? "Reject" : "Remove",
      blurb: member.status === "pending"
        ? "They can ask again with a valid invite link."
        : `${self ? "You lose" : "They lose"} access to every room in the organization, and ${self ? "your" : "their"} agents are taken out of them. Rooms ${self ? "you" : "they"} own pass to an admin.`,
      run: async () => {
        await api.del(`/org/members/${member.user_id}`);
        if (self) changed(); else { toast(`${member.display_name} removed`); await load(); }
      },
    });
  }

  const active = (members ?? []).filter((item) => item.status === "active");
  const pending = (members ?? []).filter((item) => item.status === "pending");
  return <>
    <ErrorNotice error={error} />
    <Card>
      <SectionHeader
        title={renaming ? "Rename organization" : mine.org!.name}
        description={renaming ? undefined : <>{plural(active.length, "member")} · created {formatDay(mine.org!.created)} · you are {admin ? "an admin" : "a member"}</>}
        actions={!renaming && <>
          {admin && <button className="btn-secondary btn-sm" onClick={() => setRenaming(true)}><Icon name="edit" /> Rename</button>}
          {me && <button className="btn-secondary btn-sm" onClick={() => remove({
            user_id: me.user_id, display_name: mine.org!.name, role: mine.membership!.role, status: "active", created: mine.membership!.created,
          })}>Leave</button>}
        </>}
      />
      {renaming && <div className="row">
        <input value={name} aria-label="Organization name" maxLength={120} onChange={(event) => setName(event.target.value)} autoFocus />
        <button className="btn-primary" onClick={() => void rename()} disabled={!name.trim()}>Save</button>
        <button className="btn-secondary" onClick={() => { setRenaming(false); setName(mine.org!.name); }}>Cancel</button>
      </div>}
    </Card>

    {admin && pending.length > 0 && <Card>
      <SectionHeader title="Waiting for approval" description="People who opened an invite link and asked to join." />
      <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>Name</th><th>Asked</th><th /></tr></thead>
        <tbody>{pending.map((item) => <tr key={item.user_id}>
          <td><span className="row"><Avatar name={item.display_name} size="sm" /><b>{item.display_name}</b></span></td>
          <td className="muted nowrap" title={exactTime(item.created)}>{formatAgo(item.created)}</td>
          <td className="row-actions"><div className="row">
            <button className="btn-primary btn-sm" onClick={() => void act(() => api.post(`/org/members/${item.user_id}/approve`), `${item.display_name} approved`)}>Approve</button>
            <button className="btn-secondary btn-sm" onClick={() => remove(item)}>Reject</button>
          </div></td>
        </tr>)}</tbody>
      </table></div>
    </Card>}

    <Card>
      <SectionHeader title="Members" />
      {!members ? <SkeletonRows columns={3} rows={2} /> : <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>Name</th><th>Role</th><th>Joined</th>{admin && <th />}</tr></thead>
        <tbody>{active.map((item) => <tr key={item.user_id}>
          <td><span className="row"><Avatar name={item.display_name} size="sm" /><b>{item.display_name}</b>{item.user_id === me?.user_id && <span className="muted small">you</span>}</span></td>
          <td>{item.role === "admin" ? <Badge tone="accent">Admin</Badge> : <span className="muted">Member</span>}</td>
          <td className="muted nowrap" title={item.joined ? exactTime(item.joined) : undefined}>{item.joined ? formatDay(item.joined) : "—"}</td>
          {admin && <td className="row-actions"><div className="row">{item.user_id !== me?.user_id && <OverflowMenu label={`Actions for ${item.display_name}`}>
            {item.role === "admin"
              ? <MenuItem icon="user" onClick={() => void act(() => api.patch(`/org/members/${item.user_id}`, { role: "member" }), `${item.display_name} is a member now`)}>Make member</MenuItem>
              : <MenuItem icon="key" onClick={() => void act(() => api.patch(`/org/members/${item.user_id}`, { role: "admin" }), `${item.display_name} is an admin now`)}>Make admin</MenuItem>}
            <MenuItem icon="trash" danger onClick={() => remove(item)}>Remove from organization…</MenuItem>
          </OverflowMenu>}</div></td>}
        </tr>)}</tbody>
      </table></div>}
    </Card>

    {admin && <Card>
      <SectionHeader
        title="Invite links"
        description="Anyone with a link can ask to join; an admin still approves each request. A link works for 7 days and is shown only when it is created."
        actions={<button className="btn-primary btn-sm" onClick={() => void createInvite()}><Icon name="plus" /> Create invite link</button>}
      />
      {invites.length ? <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>Created by</th><th>Created</th><th>Expires</th><th /></tr></thead>
        <tbody>{invites.map((item) => <tr key={item.invite_id}>
          <td>{item.created_by.display_name}</td>
          <td className="muted nowrap" title={exactTime(item.created)}>{formatStamp(item.created)}</td>
          <td className="muted nowrap" title={exactTime(item.expires)}>{formatStamp(item.expires)}</td>
          <td className="row-actions"><div className="row">
            <button className="btn-secondary btn-sm" onClick={() => void act(() => api.del(`/org/invites/${item.invite_id}`), "Invite link revoked")}>Revoke</button>
          </div></td>
        </tr>)}</tbody>
      </table></div> : <EmptyState compact icon="key" title="No live invite links" />}
    </Card>}

    {code && <Modal title="Invite link created" onClose={() => setCode("")}
      footer={<button className="btn-primary" onClick={() => setCode("")}>Done</button>}>
      <p className="muted small">Send this to the person you want to invite. They sign in, ask to join, and you approve them here.</p>
      <div className="secret-row">
        <code className="mono secret">{inviteLink(code)}</code>
        <CopyButton value={inviteLink(code)} label="invite link" text="Copy link" size="md" />
      </div>
      <p className="muted small">
        The link points at this console's own address, so use one the other person can
        reach. If it will not copy, select it and press Ctrl/Cmd+C — or send them the code
        on its own, which they can paste on their Organization page.
      </p>
      <div className="secret-row">
        <code className="mono secret">{code}</code>
        <CopyButton value={code} label="invite code" text="Copy code" size="md" />
      </div>
      <Banner tone="warn">This link is shown once. Revoke it here if it reaches the wrong person.</Banner>
    </Modal>}
    {confirm.dialog}
  </>;
}

/** Where an invite link lands: say what it is for, and ask to join. */
export function JoinOrganization({ code, done }: { code: string; done: () => void }) {
  const [org, setOrg] = useState<{ name: string } | null>(null);
  const [mine, setMine] = useState<MyOrg | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.get<{org: {name: string}}>(`/invites/${encodeURIComponent(code)}`), api.get<MyOrg>("/org")])
      .then(([invite, current]) => { setOrg(invite.org); setMine(current); })
      .catch(setError);
  }, [code]);
  async function ask() {
    setBusy(true);
    try { setMine(await api.post<MyOrg>(`/invites/${encodeURIComponent(code)}/accept`)); }
    catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  const elsewhere = mine?.org && mine.org.name !== org?.name;
  return <section className="page">
    <PageHeader title="Join an organization" />
    <Card>
      {error ? <EmptyState icon="warn" title="This invite cannot be used"
          blurb={<>{errorMessage(error)} A link that was retyped or cut short will not work — ask for a fresh one.</>}
          action={<button className="btn-secondary btn-sm" onClick={done}>Go to your organization</button>} />
        : !org || !mine ? <Spinner label="Reading the invite" />
        : mine.membership?.status === "pending" && !elsewhere ? <EmptyState icon="clock" title={<>Request sent to {org.name}</>}
            blurb="An admin has to approve it. The organization's rooms appear in Chat once they do."
            action={<button className="btn-secondary btn-sm" onClick={done}>Done</button>} />
        : isActiveMember(mine) && !elsewhere ? <EmptyState icon="check" title={<>You are already in {org.name}</>}
            action={<button className="btn-secondary btn-sm" onClick={done}>Open organization</button>} />
        : elsewhere ? <EmptyState icon="warn" title={<>You already belong to {mine.org!.name}</>}
            blurb={`You can only be in one organization. Leave ${mine.org!.name}, or withdraw your request to it, before joining ${org.name}.`}
            action={<button className="btn-secondary btn-sm" onClick={done}>Open organization</button>} />
        : <EmptyState icon="agents" title={<>You are invited to {org.name}</>}
            blurb="Asking to join sends a request an admin approves. Once you are in, people can invite you to rooms, and you can bring your own agents into them."
            action={<button className="btn-primary" onClick={() => void ask()} disabled={busy}>{busy ? "Asking…" : `Ask to join ${org.name}`}</button>} />}
    </Card>
  </section>;
}

/**
 * Who is in a shared room and which agents answer there.
 *
 * Anybody in the room may invite somebody from the organization; everybody brings in only
 * their own agents; the owner and admins may take anyone out. An agent in a shared room
 * answers every member with its owner's credentials and memory, which is said plainly
 * where it is added rather than discovered later.
 */
export function RoomPeople({ roomId, ownAgents, onClose, changed, left }: {
  roomId: string; ownAgents: OwnAgent[]; onClose: () => void;
  /** The room's people or agents changed. */
  changed: (room: RoomDetail) => void;
  /** The reader took themselves out of the room. */
  left: () => void;
}) {
  const me = useMe();
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [people, setPeople] = useState<OrgMember[]>([]);
  const [invitee, setInvitee] = useState("");
  const [agentId, setAgentId] = useState("");
  const [error, setError] = useState<unknown>(null);
  const confirm = useConfirm(setError);
  const toast = useToast();

  async function load() {
    try {
      const [detail, org] = await Promise.all([
        api.get<RoomDetail>(`/rooms/${roomId}`),
        api.get<{items: OrgMember[]}>("/org/members").catch(() => ({ items: [] })),
      ]);
      setRoom(detail); setPeople(org.items.filter((item) => item.status === "active"));
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { void load(); }, [roomId]);

  async function update(run: () => Promise<RoomDetail | unknown>, done: string) {
    try {
      setError(null);
      await run();
      const detail = await api.get<RoomDetail>(`/rooms/${roomId}`);
      setRoom(detail); changed(detail); toast(done);
    } catch (exception) { setError(exception); }
  }

  const inRoom = new Set(room?.members.map((item) => item.user_id));
  const invitable = people.filter((item) => !inRoom.has(item.user_id));
  const present = new Set(room?.agents.map((item) => item.agent_id));
  const addable = ownAgents.filter((item) => !present.has(item.agent_id));

  // The organization's own room: its members are the organization's, so they are not
  // added or taken out here. Agents still are — each person brings in their own.
  const everybody = Boolean(room?.is_default);
  return <Modal title={room ? <>#{room.name}</> : "Room"} width="lg" onClose={onClose}
    description={everybody
      ? "Everyone in the organization is in this room, and can mention any agent in it."
      : "Everyone here can read every conversation in the room and mention any agent in it."}
    footer={<button className="btn-primary" onClick={onClose}>Done</button>}>
    <ErrorNotice error={error} />
    {!room ? <Spinner label="Loading the room" /> : <div className="stack">
      <SectionHeader
        level={3}
        title={plural(room.members.length, "member")}
        description={everybody ? "Everybody joins when they join the organization, and leaves when they leave it." : undefined}
      />
      <ul className="people-list">{room.members.map((item) => <li key={item.user_id} className="row">
        <Avatar name={item.display_name} size="sm" />
        <b>{item.display_name}</b>
        {item.user_id === me?.user_id && <span className="muted small">you</span>}
        {item.is_owner && <Badge tone="accent">Owner</Badge>}
        <span className="grow" />
        {!everybody && !item.is_owner && (item.user_id === me?.user_id || room.can_manage) && <button className="btn-ghost btn-sm" onClick={() => confirm.ask({
          title: item.user_id === me?.user_id ? "Leave this room?" : "Remove from this room?",
          name: item.display_name, confirm: item.user_id === me?.user_id ? "Leave room" : "Remove",
          blurb: `${item.user_id === me?.user_id ? "Your" : "Their"} agents leave the room too, and no longer answer here.`,
          run: async () => {
            await api.del(`/rooms/${roomId}/members/${item.user_id}`);
            if (item.user_id === me?.user_id) { left(); return; }
            await update(async () => undefined, `${item.display_name} removed`);
          },
        })}>{item.user_id === me?.user_id ? "Leave" : "Remove"}</button>}
      </li>)}</ul>
      {!everybody && <div className="row">
        <select value={invitee} onChange={(event) => setInvitee(event.target.value)} aria-label="Invite a member" disabled={!invitable.length}>
          <option value="">{invitable.length ? "Invite somebody from the organization…" : "Everyone in the organization is here"}</option>
          {invitable.map((item) => <option key={item.user_id} value={item.user_id}>{item.display_name}</option>)}
        </select>
        <button className="btn-secondary" disabled={!invitee} onClick={() => void update(
          () => api.post(`/rooms/${roomId}/members`, { user_id: invitee }).then(() => setInvitee("")),
          "Member invited",
        )}>Invite</button>
      </div>}

      <SectionHeader level={3} title={plural(room.agents.length, "agent")} />
      {room.agents.length ? <ul className="people-list">{room.agents.map((item) => <li key={item.agent_id} className="row">
        <AgentAvatar agent={item} size="sm" />
        <b>@{item.name}</b>
        <StatusBadge tone={item.online ? "ok" : "neutral"} label={item.online ? "Online" : "Offline"} />
        <span className="muted small">{item.owner.user_id === me?.user_id ? "yours" : `${item.owner.display_name}'s`}</span>
        <span className="grow" />
        {(item.owner.user_id === me?.user_id || room.can_manage) && <button className="btn-ghost btn-sm" onClick={() => void update(
          () => api.del(`/rooms/${roomId}/agents/${item.agent_id}`),
          `@${item.name} left the room`,
        )}>Remove</button>}
      </li>)}</ul> : <p className="muted small">No agents yet. Each member brings in their own.</p>}
      <div className="row">
        <select value={agentId} onChange={(event) => setAgentId(event.target.value)} aria-label="Add one of your agents" disabled={!addable.length}>
          <option value="">{addable.length ? "Add one of your agents…" : ownAgents.length ? "All your agents are here" : "You have no agents"}</option>
          {addable.map((item) => <option key={item.agent_id} value={item.agent_id}>{item.name}</option>)}
        </select>
        <button className="btn-secondary" disabled={!agentId} onClick={() => void update(
          () => api.post(`/rooms/${roomId}/agents`, { agent_id: agentId }).then(() => setAgentId("")),
          "Agent added",
        )}>Add agent</button>
      </div>
      <Banner tone="warn">
        An agent you add answers everyone in this room with your credentials, tools, and memory.
        Its Activity tab shows everything it was asked here, and by whom.
      </Banner>
    </div>}
    {confirm.dialog}
  </Modal>;
}

/**
 * What this agent was asked in rooms, newest first — its owner's view of shared use.
 */
export function AgentActivity({ agentId, open }: {
  agentId: string;
  /** Open the conversation a delivery happened in. */
  open: (roomId: string, threadId: string | null) => void;
}) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<{items: ActivityItem[]}>(`/agents/${agentId}/activity?limit=200`)
    .then((result) => { setItems(result.items); setError(null); })
    .catch(setError);
  useEffect(() => { void load(); const timer = setInterval(load, 10_000); return () => clearInterval(timer); }, [agentId]);

  const others = (items ?? []).filter((item) => item.requested_by && !item.requested_by.is_owner).length;
  return <div className="stack">
    <SectionHeader
      title="Activity"
      description="Everything this agent was asked in rooms, and who asked. In a shared room anyone can put it to work with your credentials, so this is where to keep an eye on it."
      actions={<button className="btn-secondary btn-icon btn-sm" onClick={() => void load()} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>}
    />
    <ErrorNotice error={error} retry={() => void load()} />
    {items && items.length > 0 && others > 0 && <p className="muted small">{plural(others, "request")} from other people in the latest {items.length}.</p>}
    {!items ? <SkeletonRows columns={4} rows={3} />
      : !items.length ? <EmptyState compact icon="pulse" title="Not asked anything in a room yet" />
      : <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>When</th><th>Asked by</th><th>Room</th><th>Request</th><th>Status</th><th /></tr></thead>
        <tbody>{items.map((item) => <tr key={item.delivery_id}>
          <td className="muted nowrap" title={exactTime(item.created)}>{formatStamp(item.created)}</td>
          <td className="nowrap">{item.requested_by
            ? item.requested_by.is_owner ? <span className="muted">You</span> : <b>{item.requested_by.display_name}</b>
            : <span className="muted">An agent</span>}</td>
          <td className="nowrap">{item.room_name ? <>#{item.room_name}</> : <span className="muted">Deleted room</span>}</td>
          <td><span className="ellipsis-2" title={item.text ?? ""}>{item.text ?? <span className="muted">—</span>}</span></td>
          <td><StatusBadge tone={item.status === "completed" ? "ok" : item.status === "sent" ? "info" : item.status === "error" ? "danger" : "neutral"} label={item.status} /></td>
          <td className="row-actions"><div className="row">
            {item.room_visible && <button className="btn-ghost btn-sm" onClick={() => open(item.room_id, item.thread_id)}>Open</button>}
          </div></td>
        </tr>)}</tbody>
      </table></div>}
  </div>;
}
