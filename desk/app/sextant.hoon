::  sextant: urbit network explorer
::
::    serves a web ui at /apps/sextant and a read-only json api at
::    /apps/sextant/api/...  all data comes from local scries:
::
::      %azimuth  points, sponsors, escapes, keys (galaxy → star → planet)
::      %ames     peers + mesa chums, for connection status (qos)
::      %pals     targets / leeches / mutuals, if installed
::      %vitals   active connectivity checks, if landscape is installed
::
::    ames's view of a peer can't be trusted for "online": it marks any
::    idle peer %dead 30s after the last packet, and stamps last-contact
::    before any contact.  so we probe: a remote scry of the hash of
::    their %kids desk (+probe-path), which ships serve to anyone (%base
::    is private by default).  any answer, even an empty one, means
::    they're up.  unlike a poke, a scry can be cancelled: one that goes
::    unanswered for +patience is %yawned and nothing keeps retrying.
::    the kernel's own upgrade prober (ted/prob) uses the same trick.
::    each ship's last verdict is kept until the next probe finishes.
::
::    moons are not on azimuth, so we only know the moons our ship has
::    talked to (or our own, via jael).
::
/-  vitals, docket
/+  default-agent, dbug, server, gossip
|%
+$  versioned-state  $%(state-0 state-1 state-2 state-3 state-4 state-5 state-6 state-7 state-8)
+$  state-0  [%0 public=?]
::  tree: cached /api/tree body, rebuilt by a behn timer; not persisted
::  next: when that timer fires, so a reload can cancel it
::
+$  state-1  [%1 public=? next=(unit @da) tree=(unit octs)]
::  probes: when we last scried a ship, and when it last answered.
::  sent > got means the last probe is out, or was given up on.
::
+$  state-2
  $:  %2
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe-2)
  ==
+$  probe-2  [sent=@da got=@da]
::  ok: the verdict of the last probe that finished, kept while the next
::  one is out so a re-check never blanks a ship's status
::  dirty: probes changed since /api/tree was last cached
::
+$  state-3
  $:  %3
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe-3)
      dirty=?
  ==
+$  probe-3  [sent=@da got=@da ok=(unit ?)]
::  miss: probes in a row that went unanswered, for backing off
::
+$  state-4
  $:  %4
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe)
      dirty=?
  ==
+$  probe  [sent=@da got=@da ok=(unit ?) miss=@ud]
::  app hits, gossiped like %hits does: every install of an app (synced
::  from a publisher) is one anonymous hit, passed to mutual pals and on
::  to theirs (+hops).  .id is random per install, so relayed copies
::  count once and an uninstall can retract its own install.
::
::  share: whether we gossip our own installs
::  mine:  our installs we've announced, by [publisher desk]
::  hits:  every install we've heard of (ours included), by app
::
+$  state-5
  $:  %5
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe)
      dirty=?
      share=?
      mine=(map [ship desk] [at=@da id=@uv])
      hits=(map [ship desk] app-hits)
  ==
+$  app-card  [title=@t info=@t color=@ux image=@t version=@t]
+$  app-hits  [card=app-card ids=(map @uv [at=@da on=?])]
+$  hit       [id=@uv app=[=ship =desk] at=@da on=? card=app-card]
::  events: what %azimuth told us happened, newest first (capped)
::  watch:  ships the owner wants to hear about (Landscape notifications)
::
+$  state-6
  $:  %6
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe)
      dirty=?
      share=?
      mine=(map [ship desk] [at=@da id=@uv])
      hits=(map [ship desk] app-hits)
      events=(list event)
      watch=(set ship)
  ==
::  sweep: keep every peer checked at least this often, in the background
::  (a few at a time, stalest first); ~ for off
::
+$  state-7
  $:  %7
      public=?
      next=(unit @da)
      tree=(unit octs)
      probes=(map ship probe)
      dirty=?
      share=?
      mine=(map [ship desk] [at=@da id=@uv])
      hits=(map [ship desk] app-hits)
      events=(list event)
      watch=(set ship)
      sweep=(unit @dr)
  ==
::  chart: the sponsorship tree, one piece per galaxy, ready to send.  it
::  takes seconds to build in full, so it's built a few galaxies per event
::  and only redone where azimuth changed; statuses are laid over it when
::  it's asked for
::  todo: galaxies whose piece needs (re)building
::  full: when the whole chart was last queued
::
+$  state-8
  $:  %8
      public=?
      next=(unit @da)
      probes=(map ship probe)
      share=?
      mine=(map [ship desk] [at=@da id=@uv])
      hits=(map [ship desk] app-hits)
      events=(list event)
      watch=(set ship)
      sweep=(unit @dr)
      chart=(map @ud piece)
      todo=(list @ud)
      full=@da
  ==
::  g: the galaxy's row; s: its stars' rows, comma-separated
::
+$  piece  [g=@t s=@t stars=(set ship)]
+$  event  [at=@da who=ship what=ev]
+$  ev
  $%  [%breach rift=@ud]                ::  factory reset
      [%keys life=@ud]                  ::  new networking keys (1: first boot)
      [%sponsor to=(unit ship)]         ::  escape done, or sponsor dropped
      [%escape to=(unit ship)]          ::  escape requested, or cancelled
      [%owner to=@ux]                   ::  transferred
      [%layer2 ~]                       ::  moved to layer 2
  ==
++  max-events  500
++  all-galaxies  (gulf 0 255)
::  +chart-batch-size: stars per event (about 30ms of work), and the gap
::  between events, which lets ames and everyone else have a turn
::
++  chart-batch-size  256
++  chart-gap  (div ~s1 10)
::  mirror of the %point arm of diff:naive (lib/naive.hoon on %base)
+$  point-diff
  $:  %point  ship=@p
      $%  [%rift rift=@ud]
          [%keys keys=[life=@ud suite=@ud auth=@ crypt=@]]
          [%sponsor sponsor=(unit @p)]
          [%escape to=(unit @p)]
          [%owner address=@ux]
          [%spawn-proxy address=@ux]
          [%management-proxy address=@ux]
          [%voting-proxy address=@ux]
          [%transfer-proxy address=@ux]
          [%dominion dominion=?(%l1 %l2 %spawn)]
  ==  ==
::  mirrors of %hark's new-yarn action (sur/hark.hoon on %landscape)
+$  hark-flag     (pair ship term)
+$  hark-rope     [gop=(unit hark-flag) can=(unit (pair term hark-flag)) des=desk ted=path]
+$  hark-content  $@(@t $%([%ship p=ship] [%emph p=cord]))
+$  hark-action-1
  $:  %new-yarn
      all=?
      desk=?
      rop=hark-rope
      con=(list hark-content)
      wer=path
      but=(unit [title=cord handler=path])
  ==
++  hops      2
++  gossip-config  |=(on=? `config:gossip`[?:(on hops 0) %mutuals %mutuals |])
::  mirror of $pike (sur/hood.hoon on %base)
+$  pike
  $:  sync=(unit [=ship =desk])
      hash=@uv
      zest=?(%live %dead %held)
      wic=(set [lal=@tas num=@ud])
  ==
::
++  patience  ~s20  ::  probe unanswered this long: offline
++  recheck   ~m5   ::  don't re-probe a ship that answered this recently
++  max-out   50    ::  probes in flight at once; the rest wait their turn
++  sweep-out  40   ::  the background sweep tops up to this many in flight
::  +backoff: how long to leave a ship that has missed .miss probes in a
::  row.  most silent ships are abandoned and stay that way.
::
::  but a ship that answered within +lately is probably restarting or
::  busy, so it's asked again soon and never left for long.
::
++  lately    ~d7
++  retry     ~s50  ::  after a first miss: the next turn of the timer
++  backoff
  |=  [miss=@ud recent=?]
  ^-  @dr
  ?:  recent
    ?:  (lte miss 1)  retry
    ?:  (lte miss 5)  recheck
    ~m15
  ?:  (lte miss 1)  ~m15
  ?:  =(2 miss)  ~h1
  ?:  =(3 miss)  ~h6
  ~d1
::  +probe-path: the hash of their %kids desk as of a minute before .at.
::  %kids is public on every ship (%base isn't), and dating the case
::  makes each probe a new request: a cancelled request leaves an inert
::  entry in ames that a repeat of the same path would just join.
::
++  probe-path
  |=  at=@da
  ^-  path
  /c/z/(scot %da (sub at (add ~m1 (mod at ~s1))))/kids
+$  card  card:agent:gall
::  mirror of point:naive, so we don't need to vendor lib/naive
::
+$  address  @ux
+$  point
  $:  dominion=?(%l1 %l2 %spawn)
      $=  own
      $:  owner=[=address nonce=@]
          spawn-proxy=[=address nonce=@]
          management-proxy=[=address nonce=@]
          voting-proxy=[=address nonce=@]
          transfer-proxy=[=address nonce=@]
      ==
      $=  net
      $:  rift=@ud
          keys=[=life suite=@ud auth=@ crypt=@]
          sponsor=[has=? who=@p]
          escape=(unit @p)
  ==  ==
+$  points    (tree [ship point])
+$  naive-state  [%0 =points operators=* dns=(list @t)]
+$  sponsors  (map ship [residents=(set ship) requests=(set ship)])
+$  known     (map ship ?(%alien %known))
+$  qos       [kind=?(%live %dead %unborn %stale) last=@da]
::  mirrors of %pals types (sur/pals.hoon on the %pals desk)
+$  pal-command
  $%  [%meet =ship in=(set @ta)]
      [%part =ship in=(set @ta)]
  ==
+$  pal-records
  $:  outgoing=(jug ship @ta)
      incoming=(set ship)
      receipts=(map ship ?)
  ==
::  mirrors of %treaty types (sur/treaty.hoon on %landscape)
+$  treaty  [=ship =desk =case hash=@uv =docket:docket]
+$  treaty-update
  $%  [%ini init=(map [=ship =desk] =treaty)]
      [%add =treaty]
      [%del =ship =desk]
  ==
+$  ally-diff  $%([%add =ship] [%del =ship])
+$  ally-update
  $%  ally-diff
      [%ini init=(map ship (set [=ship =desk]))]
      [%new =ship alliance=(set [=ship =desk])]
  ==
::  per-request context, scried once
::
+$  ctx
  $:  chums=known
      peers=known
      pals=(unit [targets=(set ship) leeches=(set ship)])
  ==
--
::
%-  %+  agent:gossip  (gossip-config &)
    %-  ~(gas by *(map mark $-(* vase)))
    :~  [%sextant-hit |=(n=* !>(((soft hit) n)))]
    ==
%-  agent:dbug
=|  state-8
=*  state  -
^-  agent:gall
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    hc    ~(. +> bowl)
::
++  on-init
  ^-  (quip card _this)
  :_  this(public |, next `now.bowl, sweep `~h6, todo all-galaxies, full now.bowl)
  :~  [%pass /eyre/connect %arvo %e %connect [~ /apps/sextant] dap.bowl]
      [%pass /tree %arvo %b %wait now.bowl]
  ==
::
++  on-save  !>(state)
++  on-load
  |=  old-vase=vase
  ^-  (quip card _this)
  =/  old  !<(versioned-state old-vase)
  =/  new=state-8
    ?:  ?=(%8 -.old)  old
    =;  v=state-7
      :*  %8  public.v  next.v  probes.v  share.v  mine.v  hits.v
          events.v  watch.v  sweep.v  ~  ~  *@da
      ==
    ?:  ?=(%7 -.old)  old
    =;  s=state-6
      [%7 public.s next.s ~ probes.s dirty.s share.s mine.s hits.s events.s watch.s `~h6]
    ?:  ?=(%6 -.old)  old(tree ~)
    =;  f=state-5  [%6 public.f next.f ~ probes.f dirty.f share.f mine.f hits.f ~ ~]
    ?:  ?=(%5 -.old)  old
    =;  n=state-4  [%5 public.n next.n tree.n probes.n dirty.n & ~ ~]
    ?-  -.old
      %0  [%4 public.old ~ ~ ~ |]
      %1  [%4 public.old next.old ~ ~ |]
      %2  :*  %4  public.old  next.old  ~
              (~(run by probes.old) |=(p=probe-2 (probe-3-to-4:hc (probe-2-to-3:hc p))))
              |
          ==
      %3  [%4 public.old next.old ~ (~(run by probes.old) probe-3-to-4:hc) |]
      %4  old(tree ~)
    ==
  ::  replace any pending timer with one that fires now, and go over the
  ::  whole chart again (the old one is served meanwhile)
  ::
  :_  this(state new(next `now.bowl, todo all-galaxies, full now.bowl))
  %+  weld
    ^-  (list card)
    ?~(next.new ~ [%pass /tree %arvo %b %rest u.next.new]~)
  ^-  (list card)
  [%pass /tree %arvo %b %wait now.bowl]~
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?+    mark  (on-poke:def mark vase)
  ::  :sextant [%public &]  →  let anyone browse (read-only)
  ::
      %noun
    ?>  =(our src):bowl
    =+  !<(cmd=[%public p=?] vase)
    ~&  [dap.bowl %public p.cmd]
    `this(public p.cmd)
  ::
      %handle-http-request
    =+  !<([eyre-id=@ta req=inbound-request:eyre] vase)
    =/  site  site:(parse-request-line:server url.request.req)
    ::  POST/DELETE /api/watch/~sampel: watch a ship, or stop
    ::
    ?:  ?&  ?=([%apps %sextant %api %watch @ ~] site)
            ?=(?(%'POST' %'DELETE') method.request.req)
            authenticated.req
        ==
      =/  who  (slaw %p i.t.t.t.t.site)
      ?~  who  [(give-simple-payload:app:server eyre-id [[400 ~] ~]) this]
      =/  add=?  ?=(%'POST' method.request.req)
      =.  watch  ?:(add (~(put in watch) u.who) (~(del in watch) u.who))
      =^  cards  probes
        ?.  add  [~ probes]
        (probe-ships:hc ~[u.who] &)
      :_  this
      (weld cards (give-simple-payload:app:server eyre-id [[204 ~] ~]))
    ::  POST /api/sweep/off, /api/sweep/~h6: background recheck interval
    ::
    ?:  ?&  ?=([%apps %sextant %api %sweep @ ~] site)
            ?=(%'POST' method.request.req)
            authenticated.req
        ==
      =*  a  i.t.t.t.t.site
      =/  d=(unit @dr)  ?:(=('off' a) ~ (slaw %dr a))
      ?:  &(!=('off' a) |(?=(~ d) (lth u.d ~m30)))
        [(give-simple-payload:app:server eyre-id [[400 ~] ~]) this]
      :_  this(sweep d)
      (give-simple-payload:app:server eyre-id [[204 ~] ~])
    ::  POST /api/share/on, /api/share/off: gossip our installs, or not
    ::
    ?:  ?&  ?=([%apps %sextant %api %share ?(%on %off) ~] site)
            ?=(%'POST' method.request.req)
            authenticated.req
        ==
      =/  on=?  =('on' i.t.t.t.t.site)
      :_  this(share on)
      %+  weld
        ^-  (list card)
        :-  (configure:gossip (gossip-config on))
        ::  turning it on: say what we have
        ?.  on  ~
        %+  turn  ~(tap by mine)
        |=  [k=[ship desk] at=@da id=@uv]
        (invent:gossip %sextant-hit !>(`hit`[id k at & card:(~(gut by hits) k *app-hits)]))
      (give-simple-payload:app:server eyre-id [[204 ~] ~])
    ::  POST /api/trace/~sampel: probe every hop between us and them now,
    ::  past the usual limits (a handful of ships, asked for by the owner)
    ::
    ?:  ?&  ?=([%apps %sextant %api %trace @ ~] site)
            ?=(%'POST' method.request.req)
            authenticated.req
        ==
      =/  who  (slaw %p i.t.t.t.t.site)
      ?~  who
        :_  this
        (give-simple-payload:app:server eyre-id [[400 ~] ~])
      =^  cards  probes  (probe-ships:hc (turn (route:hc u.who) head) &)
      :_  this
      %+  weld  cards
      %+  give-simple-payload:app:server  eyre-id
      (json-response:gen:server (trace-json:hc u.who))
    ::  POST /api/recheck ["~zod", ...]: probe these now, even if they were
    ::  checked lately or are backing off, but still at most +max-out out at
    ::  once.  answers the ships it actually sent, so the rest can wait a turn
    ::
    ?:  ?&  =(~['apps' 'sextant' 'api' 'recheck'] site)
            ?=(%'POST' method.request.req)
            authenticated.req
        ==
      =/  who=(list ship)  (parse-ships:hc body.request.req)
      =/  before  probes
      =^  cards  probes  (probe-many:hc who & &)
      =/  sent=(list ship)
        %+  skim  who
        |=  w=ship
        =/  a  (~(get by before) w)
        =/  b  (~(get by probes) w)
        &(?=(^ b) |(?=(~ a) !=(sent.u.a sent.u.b)))
      :_  this
      %+  weld  cards
      %+  give-simple-payload:app:server  eyre-id
      (json-response:gen:server a+(turn sent |=(w=ship s+(scot %p w))))
    ::  POST /api/status ["~zod", ...]: status for a batch of ships.
    ::  for the owner it also probes the ones we haven't heard from lately
    ::
    ?:  ?&  =(~['apps' 'sextant' 'api' 'status'] site)
            ?=(%'POST' method.request.req)
            |(authenticated.req public)
        ==
      =/  who=(list ship)  (parse-ships:hc body.request.req)
      =^  cards  probes
        ?.  authenticated.req  [~ probes]
        (send-probes:hc who)
      :_  this
      %+  weld  cards
      %+  give-simple-payload:app:server  eyre-id
      (json-response:gen:server (statuses:hc who authenticated.req))
    ::  /api/tree: the chart, or how far along it is if it's still being
    ::  drawn for the first time
    ::
    ?:  ?&  |(authenticated.req public)
            =(~['apps' 'sextant' 'api' 'tree'] site)
        ==
      :_  this
      %+  give-simple-payload:app:server  eyre-id
      =/  hed  ~[['content-type' 'application/json'] ['cache-control' 'no-cache']]
      =/  n  ~(wyt by chart)
      ?:  (lth n 256)
        [[503 hed] `(as-octs:mimes:html (rap 3 '{"charted":' (crip (a-co:co n)) '}' ~))]
      [[200 hed] `tree-octs:hc]
    [(handle-http:hc eyre-id req) this]
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?:  ?=([%http-response @ ~] path)  `this
  ::  a pal subscribed through gossip: tell them our own installs
  ::
  ?:  =(/~/gossip/source path)
    :_  this
    ?.  share  ~
    %+  turn  ~(tap by mine)
    |=  [k=[ship desk] at=@da id=@uv]
    =/  c  card:(~(gut by hits) k *app-hits)
    [%give %fact ~ %sextant-hit !>(`hit`[id k at & c])]
  (on-watch:def path)
::
++  on-arvo
  |=  [=wire =sign-arvo]
  ^-  (quip card _this)
  ?:  ?=([%tree ~] wire)
    ?>  ?=([%behn %wake *] sign-arvo)
    =/  nex  (add now.bowl ~m1)
    ::  keep our pals and the galaxies fresh without being asked
    ::  (+want-probe limits how often each one is actually asked)
    ::
    =^  cards  probes  (send-probes:hc (weld lapsed:hc auto-targets:hc))
    ::  announce apps we've installed or removed since last time
    ::
    =^  hit-cards  state  (sync-installs:hc state)
    =.  cards  (weld cards hit-cards)
    ::  watched ships: every five minutes, never backed off
    ::
    =^  watch-cards  probes  (probe-ships:hc (skim ~(tap in watch) due-watch:hc) &)
    =.  cards  (weld cards watch-cards)
    ::  background sweep: peers not checked within .sweep, stalest first
    ::
    =^  sweep-cards  probes  sweep-stale:hc
    =.  cards  (weld cards sweep-cards)
    ::  hear about azimuth events
    ::
    =?  cards  !(~(has by wex.bowl) [/azimuth our.bowl %azimuth])
      [[%pass /azimuth %agent [our.bowl %azimuth] %watch /event] cards]
    ::  redraw what azimuth changed; and once a day all of it, in case we
    ::  missed something
    ::
    =/  again=?  (gth now.bowl (add full ~d1))
    =?  todo  again  all-galaxies
    =?  full  again  now.bowl
    =?  cards  ?=(^ todo)
      [[%pass /chart %arvo %b %wait now.bowl] cards]
    [[[%pass /tree %arvo %b %wait nex] cards] this(next `nex)]
  ::  draw a few galaxies, then let everyone else have a turn
  ::
  ?:  ?=([%chart ~] wire)
    =^  left  chart  chart-batch:hc
    :_  this(todo left)
    ?~  left  ~
    [%pass /chart %arvo %b %wait (add now.bowl chart-gap)]~
  ::  a probe answered
  ::
  ?:  ?=([%probe @ *] wire)
    =/  who  (slaw %p i.t.wire)
    ?.  &(?=(^ who) ?=([%ames %sage *] sign-arvo))  `this
    =/  p=probe  (~(gut by probes) u.who [now.bowl *@da ~ 0])
    :_  this(probes (~(put by probes) u.who p(got now.bowl, ok `&, miss 0)))
    ?.  &((~(has in watch) u.who) =(`| ok.p))  ~
    (notify:hc u.who 'is answering again')
  ::  a probe's time is up: cancel it if it's still out
  ::
  ?:  ?=([%yawn @ @ ~] wire)
    =/  who  (slaw %p i.t.wire)
    =/  at   (slaw %da i.t.t.wire)
    ?.  &(?=(^ who) ?=(^ at))  `this
    =/  p  (~(get by probes) u.who)
    ?.  &(?=(^ p) =(sent.u.p u.at) (lth got.u.p sent.u.p))  `this
    ::  one miss isn't enough to call a ship that was up offline
    ::
    =/  ok=?  &(=(`& ok.u.p) =(0 miss.u.p))
    :_  this(probes (~(put by probes) u.who u.p(ok `ok, miss +(miss.u.p))))
    :-  [%pass /probe/(scot %p u.who)/(scot %da u.at) %arvo %a %yawn u.who (probe-path u.at)]
    ?.  &((~(has in watch) u.who) !ok =(`& ok.u.p))  ~
    (notify:hc u.who 'stopped answering')
  ?.  ?=([%eyre %connect ~] wire)  (on-arvo:def wire sign-arvo)
  ?>  ?=([%eyre %bound *] sign-arvo)
  ~?  !accepted.sign-arvo  [dap.bowl %eyre-bind-failed binding.sign-arvo]
  `this
::
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  ::  a hit from a pal (or a pal's pal), via gossip
  ::
  ?:  =(/~/gossip/gossip wire)
    ?.  ?=(%fact -.sign)  `this
    ?.  =(%sextant-hit p.cage.sign)  `this
    =/  h  !<((unit hit) q.cage.sign)
    ?~  h  `this
    `this(hits (add-hit:hc hits u.h))
  ?:  ?=([%probe @ ~] wire)
    ::  acks for %ping pokes sent by an earlier version
    ::
    =/  who  (slaw %p i.t.wire)
    ?.  &(?=(^ who) ?=(%poke-ack -.sign))  `this
    =/  p=probe  (~(gut by probes) u.who [now.bowl *@da ~ 0])
    `this(probes (~(put by probes) u.who p(got now.bowl, ok `&, miss 0)))
  ::  azimuth: one diff per fact; the first fact is the whole state
  ::
  ?:  ?=([%azimuth ~] wire)
    ?+  -.sign  `this
        %kick  :_(this [%pass /azimuth %agent [our.bowl %azimuth] %watch /event]~)
        %watch-ack
      ~?  ?=(^ p.sign)  [dap.bowl %azimuth-watch-failed]
      `this
    ::
        %fact
      ?.  =(%naive-diffs p.cage.sign)  `this
      =/  d  ((soft point-diff) q.q.cage.sign)
      ?~  d  `this
      =/  e  (to-event:hc u.d)
      ?~  e  `this
      =/  ev=event  [now.bowl ship.u.d u.e]
      :_  %=  this
            events  (scag max-events `(list event)`[ev events])
            todo    (weld todo (skip (touched:hc ship.u.d u.e) |=(g=@ud ?=(^ (find ~[g] todo)))))
          ==
      ?.  (~(has in watch) ship.u.d)  ~
      (notify:hc ship.u.d (describe:hc u.e))
    ==
  ?.  ?=([?(%ping %pal %ally %install %hi %hark) *] wire)  (on-agent:def wire sign)
  ?.  ?=(%poke-ack -.sign)  `this
  ~?  ?=(^ p.sign)  [dap.bowl %poke-failed wire]
  `this
::
++  on-peek   on-peek:def
++  on-leave  on-leave:def
++  on-fail   on-fail:def
--
::
::  helper core
::
|_  =bowl:gall
::  +bp: scry path /our/[desk-or-agent]/now/...
::
++  bp
  |=  [d=@tas p=path]
  ^-  path
  [(scot %p our.bowl) d (scot %da now.bowl) p]
::
++  respond
  |=  [type=@t =octs]
  ^-  simple-payload:http
  [[200 ['content-type' type]~] `octs]
::
::  +handle-http: route a request
::
++  handle-http
  |=  [eyre-id=@ta req=inbound-request:eyre]
  ^-  (list card)
  =/  give  (cury give-simple-payload:app:server eyre-id)
  =/  rl    (parse-request-line:server url.request.req)
  =/  site=(list @t)
    ?.  ?=([%apps %sextant *] site.rl)  ~
    t.t.site.rl
  =/  authed=?  authenticated.req
  =/  get=?     ?=(%'GET' method.request.req)
  ?.  |(authed public)
    ?:  ?=([%api *] site)
      (give [[403 ~] `(as-octs:mimes:html '{"error":"login required"}')])
    (give (login-redirect:gen:server request.req))
  ?+    site  (give not-found:gen:server)
      ~
    (give (respond 'text/html' (file /web/index/html)))
  ::
      [%app ~]
    (give (respond 'text/javascript' (file /web/app/js)))
  ::
      [%style ~]
    (give (respond 'text/css' (file /web/style/css)))
  ::
      [%sigil ~]
    (give (respond 'text/javascript' (file /web/sigil/js)))
  ::
      [%icon ~]
    (give (respond 'image/png' (file /web/icon/png)))
  ::
      [%fonts ?(%jetbrains %sharetech) ~]
    %-  give
    :-  [200 ~[['content-type' 'font/woff2'] ['cache-control' 'max-age=604800']]]
    `.^(octs %cx (bp q.byk.bowl /web/fonts/[i.t.site]/woff2))
  ::  widgets for %vantage (see /vantage/json)
  ::
      [%widgets ?(%radar %watchlist %galaxies %azimuth) ~]
    (give (respond 'text/html' (file /web/widgets/[i.t.site]/html)))
  ::
      [%widgets %common ~]
    (give (respond 'text/javascript' (file /web/widgets/common/js)))
  ::
      [%api *]
    ?:  ?=([%ping @ ~] t.site)
      =/  who  (slaw %p i.t.t.site)
      ?~  who  (give [[400 ~] ~])
      ?.  get
        ::  starting a check sends network traffic; owner only
        ::
        ?.  authed  (give [[403 ~] ~])
        ?.  (running %vitals)  (give (json-response:gen:server (ping-json u.who)))
        :-  :*  %pass  /ping/(scot %p u.who)  %agent  [our.bowl %vitals]
                %poke  %run-check  !>(u.who)
            ==
        (give (json-response:gen:server (ping-json u.who)))
      (give (json-response:gen:server (ping-json u.who)))
    ?:  ?=([%watch-test ~] t.site)
      ::  a sample watch alert, to check Landscape shows them (owner, POST)
      ::
      ?.  authed  (give [[403 ~] ~])
      ?:  get  (give [[405 ~] ~])
      ?.  (running %hark)  (give [[409 ~] ~])
      %+  weld  (notify our.bowl 'test alert from sextant: watch alerts will look like this')
      (give [[204 ~] ~])
    ?:  ?=([%hi @ ~] t.site)
      ::  say hi, like |hi: one message, which also introduces a comet
      ::  to a ship that has never heard of it (owner only, POST)
      ::
      =/  who  (slaw %p i.t.t.site)
      ?~  who  (give [[400 ~] ~])
      ?.  authed  (give [[403 ~] ~])
      ?:  get  (give [[405 ~] ~])
      :-  :*  %pass  /hi/(scot %p u.who)  %agent  [our.bowl %hood]
              %poke  %helm-send-hi  !>([u.who ~])
          ==
      (give [[204 ~] ~])
    ?:  ?=([%pal @ ~] t.site)
      ::  add (POST) or remove (DELETE) a pal; owner only
      ::
      =/  who  (slaw %p i.t.t.site)
      ?~  who  (give [[400 ~] ~])
      ?.  authed  (give [[403 ~] ~])
      ?.  (running %pals)  (give [[409 ~] ~])
      =/  del=?  ?=(%'DELETE' method.request.req)
      ?.  |(del ?=(%'POST' method.request.req))  (give [[405 ~] ~])
      =/  cmd=pal-command  ?:(del [%part u.who ~] [%meet u.who ~])
      :-  :*  %pass  /pal/(scot %p u.who)  %agent  [our.bowl %pals]
              %poke  %pals-command  !>(cmd)
          ==
      (give [[204 ~] ~])
    ?:  &(?=([%apps @ ~] t.site) !get)
      ::  look up the apps a ship publishes, via %treaty (owner only)
      ::
      =/  who  (slaw %p i.t.t.site)
      ?~  who  (give [[400 ~] ~])
      ?.  authed  (give [[403 ~] ~])
      ?.  (running %treaty)  (give [[409 ~] ~])
      :-  :*  %pass  /ally/(scot %p u.who)  %agent  [our.bowl %treaty]
              %poke  %ally-update-0  !>(`ally-diff`[%add u.who])
          ==
      (give [[204 ~] ~])
    ?:  ?=([%uninstall @ ~] t.site)
      ::  uninstall one of our desks (owner only, POST); never %base or
      ::  sextant itself, which would pull the page out from under us
      ::
      =*  d  i.t.t.site
      ?.  ((sane %tas) d)  (give [[400 ~] ~])
      ?.  authed  (give [[403 ~] ~])
      ?:  get  (give [[405 ~] ~])
      ?:  |(=(%base d) =(q.byk.bowl d))  (give [[409 ~] ~])
      :-  :*  %pass  /install/uninstall/[d]  %agent  [our.bowl %hood]
              %poke  %kiln-uninstall  !>(`desk`d)
          ==
      (give [[204 ~] ~])
    ?:  ?=([%install @ @ ~] t.site)
      ::  install a desk a ship publishes (owner only, POST)
      ::
      =/  who  (slaw %p i.t.t.site)
      =*  d  i.t.t.t.site
      ?.  &(?=(^ who) ((sane %tas) d))  (give [[400 ~] ~])
      ?.  authed  (give [[403 ~] ~])
      ?:  get  (give [[405 ~] ~])
      ::  a desk we uninstalled is still here, suspended; kiln won't wake
      ::  it for an identical remote, so revive it too (as Landscape does)
      ::
      =/  pk  .^((map desk pike) %gx (bp %hood /kiln/pikes/kiln-pikes))
      =/  old  (~(get by pk) d)
      =/  wake=(list card)
        ?.  &(?=(^ old) !?=(%live zest.u.old))  ~
        :~  :*  %pass  /install/revive/[d]  %agent  [our.bowl %hood]
                %poke  %kiln-revive  !>(`desk`d)
        ==  ==
      %+  weld
        ^-  (list card)
        :-  :*  %pass  /install/(scot %p u.who)/[d]  %agent  [our.bowl %hood]
                %poke  %kiln-install  !>([`desk`d `ship`u.who `desk`d])
            ==
        wake
      (give [[204 ~] ~])
    ?.  get  (give [[405 ~] ~])
    =/  res=(unit json)  (api t.site)
    ?~  res  (give not-found:gen:server)
    (give (json-response:gen:server u.res))
  ==
::
::  +chart-batch: draw galaxies off .todo until we've done about
::  +chart-batch-size stars; what's left, and the chart
::
++  chart-batch
  ^-  [(list @ud) (map @ud piece)]
  =/  pos  points:nas
  =/  sp   spo
  =/  ch   chart
  =/  td   todo
  =|  n=@ud
  |-
  ?:  |(?=(~ td) (gte n chart-batch-size))  [td ch]
  =/  c=piece  (chart-galaxy i.td pos sp)
  $(td t.td, ch (~(put by ch) i.td c), n (add +(n) ~(wyt in stars.c)))
::
::  +chart-galaxy: a galaxy and every star it sponsors now, as rows of
::  /api/tree.  status and pals (always 0 here) are laid over at the end
::
++  chart-galaxy
  |=  [g=@ud pos=points sp=sponsors]
  ^-  piece
  =,  enjs:format
  =/  kids
    |=(k=@p ~(tap in residents:(~(gut by sp) k [residents=~ requests=~])))
  =/  ks=(list @p)  (sort (kids `@p`g) lth)
  =/  ss=(list @p)  (skim ks |=(k=@p ?=(%king (clan:title k))))
  =/  np=@ud  (lent (skim ks |=(k=@p ?=(%duke (clan:title k)))))
  =/  life
    |=(pin=(unit point) `json`?~(pin n+'-1' (numb life.keys.net.u.pin)))
  =/  row
    |=  k=@p
    ^-  json
    =/  pin  (get-point pos k)
    :-  %a
    :~  s+(scot %p k)  (numb g)  (numb (index k))  (numb 0)  (life pin)  (numb 0)
        (numb (lent (kids k)))
        ?~(pin ~ ?~(escape.net.u.pin ~ s+(scot %p u.escape.net.u.pin)))
    ==
  =/  gal=json
    :-  %a
    :~  s+(scot %p `@p`g)  (numb 0)  (life (get-point pos `@p`g))  (numb 0)
        (numb (lent ss))  (numb np)
    ==
  =/  all=@t  (en:json:html a+(turn ss row))
  [(en:json:html gal) (cut 3 [1 (sub (met 3 all) 2)] all) (silt ss)]
::
::  +touched: galaxies to redraw after an azimuth event about .who: the
::  one it's under now, the one it was drawn under, and its parent's
::
++  touched
  |=  [who=ship e=ev]
  ^-  (list @ud)
  ?.  ?=(?(%sponsor %escape %keys) -.e)  ~
  =/  pos  points:nas
  =/  top
    |=  k=ship
    ^-  (list @ud)
    =/  g  (rear (chain pos k))
    ?.(?=(%czar (clan:title g)) ~ ~[`@ud`g])
  =/  was=(list @ud)
    %+  murn  ~(tap by chart)
    |=([g=@ud c=piece] ?.((~(has in stars.c) who) ~ `g))
  ~(tap in (silt :(weld (top who) (top (^sein:title who)) was)))
::
::  +tree-octs: the body of /api/tree.  g and s come from the chart; p
::  is what we know now: {"~zod": [st, rel], ...} for the galaxies and
::  stars we've probed or have as pals.
::  st: 0 unknown, 1 live, 2 dead.  rel: 1 we added them, 2 they added us
::
++  tree-octs
  ^-  octs
  =/  =ctx  get-ctx
  =/  big  |=(k=ship (lth k 0x1.0000))
  =/  who=(set ship)
    =/  ps=(set ship)
      ?~  pals.ctx  ~
      (~(uni in targets.u.pals.ctx) leeches.u.pals.ctx)
    (~(put in (~(uni in ps) ~(key by probes))) our.bowl)
  =/  now=json
    :-  %o
    %-  malt
    %+  turn  (skim ~(tap in who) big)
    |=(k=ship [(scot %p k) a+~[(numb:enjs:format (st k ctx)) (numb:enjs:format (rel k ctx))]])
  =/  ps=(list piece)  (turn all-galaxies |=(g=@ud (~(got by chart) g)))
  =/  commas
    |=  l=(list @t)
    ^-  (list @t)
    ?~  l  ~
    ?~  t.l  l
    [i.l ',' $(l t.l)]
  %-  as-octs:mimes:html
  %+  rap  3
  ;:  weld
    `(list @t)`~['{"g":[']
    (commas (turn ps |=(c=piece g.c)))
    `(list @t)`~['],"s":[']
    (commas (murn ps |=(c=piece ?:(=('' s.c) ~ `s.c))))
    `(list @t)`~['],"p":' (en:json:html now) '}']
  ==
::
++  st
  |=  [who=ship =ctx]
  ^-  @ud
  ?:  =(who our.bowl)  1
  ?.  (~(has by probes) who)  0
  =/  q  (status who ctx)
  ?~  q  0
  ?-(kind.u.q %live 1, %dead 2, %unborn 0, %stale 0)
::
++  rel
  |=  [who=ship =ctx]
  ^-  @ud
  ?~  pals.ctx  0
  %+  add  ?:((~(has in targets.u.pals.ctx) who) 1 0)
  ?:((~(has in leeches.u.pals.ctx) who) 2 0)
::
++  file
  |=  =path
  ^-  octs
  (as-octs:mimes:html .^(@t %cx (bp q.byk.bowl path)))
::
++  running
  |=  dap=term
  ^-  ?
  .^(? %gu (bp dap /$))
::
::  +api: json endpoints
::
++  api
  |=  site=(list @t)
  ^-  (unit json)
  =,  enjs:format
  =/  =ctx  get-ctx
  ?+    site  ~
  ::  /api/me: who's hosting, what's available
  ::
      [%me ~]
    :-  ~
    %-  pairs
    :~  ship+s+(scot %p our.bowl)
        public+b+public
        pals+b+(running %pals)
        vitals+b+(running %vitals)
        points+(numb ~(wyt by points:nas))
        hark+b+(running %hark)
        groups+b+(running %groups)
        sweep+?~(sweep ~ (numb (div u.sweep ~s1)))
    ==
  ::  /api/ship/~sampel: one ship in detail
  ::
      [%ship @ ~]
    =/  who  (slaw %p i.t.site)
    ?~  who  ~
    `(detail-json u.who ctx)
  ::  /api/residents/~sampel: ships sponsored by this one
  ::
      [%residents @ ~]
    =/  who  (slaw %p i.t.site)
    ?~  who  ~
    =/  pos  points:nas
    =/  rez  (~(gut by spo) u.who [residents=~ requests=~])
    :-  ~
    %-  pairs
    :~  :-  %residents
        :-  %a
        %+  turn  (sort ~(tap in residents.rez) lth)
        |=(k=@p (ship-json k (get-point pos k) ctx))
      ::
        :-  %requests
        :-  %a
        %+  turn  (sort ~(tap in requests.rez) lth)
        |=(k=@p (ship-json k (get-point pos k) ctx))
    ==
  ::  /api/galaxies: all 256, compact: [name st life rel last], see
  ::  +tree-octs; last is when it last answered
  ::
      [%galaxies ~]
    =/  pos  points:nas
    :-  ~
    :-  %a
    %+  turn  all-galaxies
    |=  g=@ud
    ^-  json
    =/  pin  (get-point pos `@p`g)
    =/  p    (~(get by probes) `@p`g)
    :-  %a
    :~  s+(scot %p `@p`g)
        (numb (st `@p`g ctx))
        ?~(pin n+'-1' (numb life.keys.net.u.pin))
        (numb (rel `@p`g ctx))
        ?~(p ~ ?:(=(*@da got.u.p) ~ (time got.u.p)))
    ==
  ::  /api/trace/~sampel: the hops between us and them, with how each
  ::  answered (see +trace-json)
  ::
      [%trace @ ~]
    =/  who  (slaw %p i.t.site)
    ?~  who  ~
    `(trace-json u.who)
  ::  /api/events: azimuth events, newest first
  ::
      [%events ~]
    `(events-json events)
  ::  the last 40; or the last 40 about us, our pals and watched ships
  ::
      [%events %recent ~]
    `(events-json (scag 40 events))
      [%events %mine ~]
    =/  us=(set @p)
      =/  w  (~(put in watch) our.bowl)
      ?~  pals.ctx  w
      (~(uni in (~(uni in w) targets.u.pals.ctx)) leeches.u.pals.ctx)
    =/  about
      |=  e=event
      ?|  (~(has in us) who.e)
          ?&  ?=(?(%sponsor %escape) -.what.e)
              ?=(^ to.what.e)
              (~(has in us) u.to.what.e)
      ==  ==
    `(events-json (scag 40 (skim events about)))
  ::  /api/watch: the ships we watch, with status
  ::
      [%watch ~]
    =/  pos  points:nas
    :-  ~
    :-  %a
    %+  turn  (sort ~(tap in watch) lth)
    |=(k=@p (ship-json k (get-point pos k) ctx))
  ::  /api/owner/0x...: every point this address owns or is a proxy for
  ::
      [%owner @ ~]
    =/  a  (rush i.t.site ;~(pfix (jest '0x') hex))
    ?~  a  ~
    `(owner-json u.a ctx)
  ::  /api/catalog: every published app our ship knows of
  ::
      [%catalog ~]
    `catalog-json
  ::  /api/apps/~sampel: what this ship publishes, as %treaty knows it
  ::
      [%apps @ ~]
    =/  who  (slaw %p i.t.site)
    ?~  who  ~
    `(apps-json u.who)
  ::  /api/desk/foo: one of our desks in detail (see +desk-json)
  ::
      [%desk @ ~]
    ?.  ((sane %tas) i.t.site)  ~
    `(desk-json i.t.site)
  ::  /api/pals: our pals graph, with status
  ::
      [%pals ~]
    ?~  pals.ctx  `~
    =/  pos  points:nas
    =/  all  (~(uni in targets.u.pals.ctx) leeches.u.pals.ctx)
    :-  ~
    :-  %a
    %+  turn  (sort ~(tap in all) lth)
    |=(k=@p (ship-json k (get-point pos k) ctx))
  ::  /api/peers: every ship our ship knows on the network
  ::
      [%peers ~]
    `(peers-json ctx 0 1.000.000)
  ::  the same in pages of 300, so reading them all doesn't hold the ship
  ::  up for a second or more; past the end is []
  ::
      [%peers @ ~]
    =/  n  (rush i.t.site dem)
    ?~  n  ~
    `(peers-json ctx (mul 300 u.n) 300)
  ==
::
::  +peers-json: .len of the peers our ship knows, from .from
::
++  peers-json
  |=  [=ctx from=@ud len=@ud]
  ^-  json
  =/  pos  points:nas
  =/  all=(list @p)
    %+  sort
      ~(tap in (~(uni in ~(key by chums.ctx)) ~(key by peers.ctx)))
    lth
  :-  %a
  %+  turn  (scag len (slag from all))
  |=(k=@p (ship-json k (get-point pos k) ctx))
::
::  data access
::
++  get-ctx
  ^-  ctx
  :+  .^(known %ax (bp %$ /chums))
    .^(known %ax (bp %$ /peers))
  ?.  (running %pals)  ~
  :-  ~
  :-  .^((set ship) %gx (bp %pals /targets/noun))
  .^((set ship) %gx (bp %pals /leeches/noun))
::
++  nas  .^(naive-state %gx (bp %azimuth /nas/noun))
++  spo  .^(sponsors %gx (bp %azimuth /spo/noun))
::
++  get-point
  |=  [a=points who=ship]
  ^-  (unit point)
  ?~  a  ~
  ?:  =(who -.n.a)  `+.n.a
  ?:  (por who -.n.a)
    $(a l.a)
  $(a r.a)
::
::  +por: azimuth's "parent order" (galaxy byte, star byte, then rest),
::  which keeps every star's and galaxy's subtree contiguous
::
++  por
  |=  [a=@p b=@p]
  ^-  ?
  ?:  =(a b)  &
  =|  i=@
  |-
  ?:  =(i 2)  (lte a b)
  =+  [c=(end 3 a) d=(end 3 b)]
  ?:  =(c d)
    $(a (rsh 3 a), b (rsh 3 b), i +(i))
  (lth c d)
::
::  +ames-qos: what ames knows about our connection to .who.  a ship
::  can be in both the mesa (chums) and old-ames (peers) tables, and
::  only one of them is current, so take whichever heard most recently
::
++  ames-qos
  |=  [who=ship =ctx]
  ^-  (unit qos)
  =/  c=(unit qos)
    ?.  =(`%known (~(get by chums.ctx) who))  ~
    =/  c  .^(chum-state:ames %ax (bp %$ /chums/(scot %p who)))
    ?.  ?=(%known -.c)  ~
    `[-.qos.+.c last-contact.qos.+.c]
  =/  p=(unit qos)
    ?.  =(`%known (~(get by peers.ctx) who))  ~
    =/  s  .^(ship-state:ames %ax (bp %$ /peers/(scot %p who)))
    ?.  ?=(%known -.s)  ~
    `[-.qos.+.s last-contact.qos.+.s]
  ?~  c  p
  ?~  p  c
  ?:((gth last.u.p last.u.c) p c)
::
::  +status: from our probes only.  ames's own view can't be trusted:
::  it marks any idle peer %dead 30s after the last packet, and stamps
::  last-contact when keys arrive or (under mesa) when we merely send.
::
::    %live:    the last finished probe was answered (last: when), or
::              it's the first to go unanswered since one was
::    %dead:    probes are going unanswered past +patience
::              (last: when we last heard from them, if ever)
::    %unborn:  never probed, and ames has keys but nothing more
::
::    a probe in flight leaves the previous verdict standing.
::
++  status
  |=  [who=ship =ctx]
  ^-  (unit qos)
  ?:  =(who our.bowl)  `[%live now.bowl]
  =/  p  (~(get by probes) who)
  ?~  p
    =/  a  (ames-qos who ctx)
    ?:(&(?=(^ a) ?=(%unborn kind.u.a)) a ~)
  ::  overdue counts as unanswered even before the yawn timer lands
  ::
  ?:  &((gth sent.u.p got.u.p) (lth sent.u.p (sub now.bowl patience)))
    `[?:(=(`& ok.u.p) %live %dead) got.u.p]
  ?~  ok.u.p  ~
  `[?:(u.ok.u.p %live %dead) got.u.p]
::
::  +in-flight: probe out and not yet given up on
::
++  in-flight
  |=  p=(unit probe)
  ^-  ?
  ?~  p  |
  &((gth sent.u.p got.u.p) (gth sent.u.p (sub now.bowl patience)))
::
::  +want-probe: is it worth asking .who?
::
++  want-probe
  |=  [who=ship p=(unit probe)]
  ^-  ?
  ?:  =(who our.bowl)  |
  ?~  p  &
  ?:  (gte got.u.p sent.u.p)  (lth got.u.p (sub now.bowl recheck))
  (lth sent.u.p (sub now.bowl (backoff miss.u.p (recent u.p))))
::
::  +recent: has it answered +lately?
::
++  recent
  |=  p=probe
  ^-  ?
  (gth got.p (sub now.bowl lately))
::
::  +lapsed: ships that answered +lately but missed their last probe
::
++  lapsed
  ^-  (list ship)
  %+  murn  ~(tap by probes)
  |=  [w=ship p=probe]
  ?.(&((gth miss.p 0) (recent p)) ~ `w)
::
++  probe-3-to-4
  |=  p=probe-3
  ^-  probe
  [sent.p got.p ok.p ?:(=(`| ok.p) 1 0)]
::
++  probe-2-to-3
  |=  p=probe-2
  ^-  probe-3
  :+  sent.p  got.p
  ?:  (gte got.p sent.p)  ?:(=(*@da got.p) ~ `&)
  `|
::
::  +send-probes: scry each ship that needs it, with a deadline, keeping
::  at most +max-out in flight; the rest go out on later calls
::
++  send-probes
  |=  who=(list ship)
  (probe-ships who |)
::
::  +probe-ships: .force skips +max-out and +want-probe's waits (but
::  never doubles up on a probe already out)
::
++  probe-ships
  |=  [who=(list ship) force=?]
  (probe-many who force !force)
::
::  +probe-many: .skip ignores +want-probe's waits; .cap keeps +max-out
::
++  probe-many
  |=  [who=(list ship) skip=? cap=?]
  ^-  (quip card (map ship probe))
  =/  ps  probes
  =/  out=@ud  (lent (skim ~(val by ps) |=(p=probe (in-flight `p))))
  =|  cards=(list card)
  |-
  ?~  who  [cards ps]
  ?:  &(cap (gte out max-out))  [cards ps]
  =*  w  i.who
  =/  p  (~(get by ps) w)
  ?.  ?:  skip  &(!=(w our.bowl) !(in-flight p))
      (want-probe w p)
    $(who t.who)
  =/  wir  /(scot %p w)/(scot %da now.bowl)
  %=  $
    who    t.who
    out    +(out)
    ps     (~(put by ps) w ?~(p [now.bowl *@da ~ 0] u.p(sent now.bowl)))
    cards
      :*  [%pass [%probe wir] %arvo %a %keen ~ w (probe-path now.bowl)]
          [%pass /yawn/(scot %p w)/(scot %da now.bowl) %arvo %b %wait (add now.bowl patience)]
          cards
      ==
  ==
::
::  +auto-targets: who the timer keeps fresh: booted galaxies and pals
::
++  auto-targets
  ^-  (list ship)
  =/  pos  points:nas
  =/  gals=(list ship)
    %+  skim  (turn (gulf 0 255) |=(a=@ `@p`a))
    |=  g=@p
    =/  pin  (get-point pos g)
    &(?=(^ pin) (gth life.keys.net.u.pin 0))
  ?.  (running %pals)  gals
  =/  =ctx  get-ctx
  ?~  pals.ctx  gals
  (weld gals ~(tap in (~(uni in targets.u.pals.ctx) leeches.u.pals.ctx)))
::
::  +sweep-stale: the background sweep.  peers not asked within .sweep,
::  stalest first, topping up to +sweep-out in flight; it skips backoff
::  (that's the point) but stays under +max-out with everything else
::
++  sweep-stale
  ^-  (quip card (map ship probe))
  ?~  sweep  [~ probes]
  =/  out=@ud  (lent (skim ~(val by probes) |=(p=probe (in-flight `p))))
  ?:  (gte out sweep-out)  [~ probes]
  =/  =ctx  get-ctx
  =/  cut  (sub now.bowl u.sweep)
  =/  old=(list [w=ship at=@da])
    %+  murn  ~(tap in (~(uni in ~(key by chums.ctx)) ~(key by peers.ctx)))
    |=  w=ship
    ^-  (unit [ship @da])
    ?:  =(w our.bowl)  ~
    =/  p  (~(get by probes) w)
    =/  at=@da  ?~(p *@da sent.u.p)
    ?.((lth at cut) ~ `[w at])
  =/  pick=(list ship)
    %+  turn
      %+  scag  (sub sweep-out out)
      (sort old |=([a=[ship @da] b=[ship @da]] (lth +.a +.b)))
    head
  (probe-many pick & &)
::
::  +parse-ships: a json array of @p strings, deduped, at most 1.000
::
++  parse-ships
  |=  body=(unit octs)
  ^-  (list ship)
  ?~  body  ~
  =/  j  (de:json:html `@t`q.u.body)
  ?~  j  ~
  =/  l  ((ar:dejs-soft:format so:dejs-soft:format) u.j)
  ?~  l  ~
  (scag 1.000 ~(tap in (silt (murn u.l (cury slaw %p)))))
::
::  +statuses: {"~zod": [status, last, waiting], ...}.  waiting: a probe
::  is out, or (for the owner, whose reads send them) one is queued
::
++  statuses
  |=  [who=(list ship) owner=?]
  ^-  json
  =/  =ctx  get-ctx
  :-  %o
  %-  malt
  %+  turn  who
  |=  w=ship
  ^-  [@t json]
  =/  q  (status w ctx)
  =/  p  (~(get by probes) w)
  :-  (scot %p w)
  :-  %a
  :~  ?~(q ~ s+kind.u.q)
      ?~(q ~ ?:(=(*@da last.u.q) ~ (time:enjs:format last.u.q)))
      b+|((in-flight p) &(owner (want-probe w p)))
  ==
::
::  json
::
++  kind
  |=  who=ship
  ^-  @t
  ?-  (clan:title who)
    %czar  'galaxy'
    %king  'star'
    %duke  'planet'
    %earl  'moon'
    %pawn  'comet'
  ==
::
::  +apps-json: allied?, published desks, and their dockets
::
++  apps-json
  |=  who=ship
  ^-  json
  =,  enjs:format
  ?.  (running %treaty)  (pairs ~[treaty+b+|])
  =/  al  .^(ally-update %gx (bp %treaty /allies/ally-update-0))
  =/  ali=(unit (set [@p @tas]))
    ?.  ?=(%ini -.al)  ~
    (~(get by init.al) who)
  =/  tu  .^(treaty-update %gx (bp %treaty /treaties/(scot %p who)/treaty-update-0))
  =/  ts=(list [[@p @tas] treaty])
    ?.  ?=(%ini -.tu)  ~
    ~(tap by init.tu)
  =/  have  have-map
  %-  pairs
  :~  treaty+b+&
      allied+b+?=(^ ali)
      desks+a+?~(ali ~ (turn ~(tap in u.ali) |=([s=@p d=@tas] s+d)))
      apps+a+(turn ts |=([[s=@p d=@tas] t=treaty] (app-json s d t have)))
  ==
::
::  +app-json: one published app, as its docket describes it
::
++  app-json
  |=  [s=@p d=@tas t=treaty have=(map @tas @t)]
  ^-  json
  =,  enjs:format
  =/  k  docket.t
  %-  pairs
  :~  ship+s+(scot %p s)
      desk+s+d
      title+s+title.k
      info+s+info.k
      color+s+(crip ((x-co:co 6) color.k))
      image+?~(image.k ~ s+u.image.k)
      version+s+(crip "{(scow %ud major.version.k)}.{(scow %ud minor.version.k)}.{(scow %ud patch.version.k)}")
      website+s+website.k
      license+s+license.k
      hash+s+(scot %uv hash.t)
      installed+b+(~(has by have) d)
      launch+(launch-json have d)
  ==
::
::  +catalog-json: every app our ship knows is published anywhere, and
::  the publishers we follow (allies) with how many desks each lists
::
++  catalog-json
  ^-  json
  =,  enjs:format
  ?.  (running %treaty)  (pairs ~[treaty+b+|])
  =/  al  .^(ally-update %gx (bp %treaty /allies/ally-update-0))
  =/  als=(list [@p (set [@p @tas])])  ?.(?=(%ini -.al) ~ ~(tap by init.al))
  =/  tu  .^(treaty-update %gx (bp %treaty /treaties/treaty-update-0))
  =/  ts=(list [[@p @tas] treaty])  ?.(?=(%ini -.tu) ~ ~(tap by init.tu))
  =/  have  have-map
  %-  pairs
  :~  treaty+b+&
      :-  %allies
      :-  %a
      %+  turn  als
      |=  [s=@p ds=(set [@p @tas])]
      (pairs ~[ship+s+(scot %p s) desks+(numb ~(wyt in ds))])
      apps+a+(turn ts |=([[s=@p d=@tas] t=treaty] (app-json s d t have)))
      share+b+share
      hops+(numb hops)
      hits+(hits-json have)
  ==
::
::  +index: slot number within the parent (byte/halfword/word above it)
::
++  index
  |=  who=ship
  ^-  @ud
  ?-  (clan:title who)
    %czar  `@ud`who
    %king  (rsh 3 who)
    %duke  (rsh 4 who)
    %earl  (rsh 5 who)
    %pawn  0
  ==
::
++  ship-json
  |=  [who=ship pin=(unit point) =ctx]
  ^-  json
  =,  enjs:format
  =/  q  (status who ctx)
  %-  pairs
  :~  ship+s+(scot %p who)
      kind+s+(kind who)
      idx+(numb (index who))
      parent+?:(?=(%czar (clan:title who)) ~ s+(scot %p (^sein:title who)))
      status+?~(q ~ s+kind.u.q)
      last+?~(q ~ ?:(=(*@da last.u.q) ~ (time last.u.q)))
      life+?~(pin ~ (numb life.keys.net.u.pin))
      rift+?~(pin ~ (numb rift.net.u.pin))
      layer+?~(pin ~ s+dominion.u.pin)
      sponsor+?~(pin ~ ?.(has.sponsor.net.u.pin ~ s+(scot %p who.sponsor.net.u.pin)))
      escape+?~(pin ~ ?~(escape.net.u.pin ~ s+(scot %p u.escape.net.u.pin)))
      target+?~(pals.ctx ~ b+(~(has in targets.u.pals.ctx) who))
      leech+?~(pals.ctx ~ b+(~(has in leeches.u.pals.ctx) who))
      watched+b+(~(has in watch) who)
      checked+=/(p (~(get by probes) who) ?~(p ~ ?:(=(*@da sent.u.p) ~ (time sent.u.p))))
  ==
::
++  detail-json
  |=  [who=ship =ctx]
  ^-  json
  =,  enjs:format
  =/  pin  (get-point points:nas who)
  =/  rez  (~(gut by spo) who [residents=~ requests=~])
  =/  base  (ship-json who pin ctx)
  ?>  ?=(%o -.base)
  :-  %o
  %-  ~(gas by p.base)
  :~  residents+(numb ~(wyt in residents.rez))
      requests+(numb ~(wyt in requests.rez))
      owner+?~(pin ~ (addr address.owner.own.u.pin))
      ['spawnProxy' ?~(pin ~ (addr address.spawn-proxy.own.u.pin))]
      ['managementProxy' ?~(pin ~ (addr address.management-proxy.own.u.pin))]
      chain+a+(turn (saxo who) |=(k=@p s+(scot %p k)))
    ::  palAck: did %pals get an ack for our request? null = waiting
    ::
      :-  %'palAck'
      ?.  (running %pals)  ~
      =/  rec  .^(pal-records %gx (bp %pals /noun))
      =/  a  (~(get by receipts.rec) who)
      ?~(a ~ b+u.a)
  ==
::
::  +desk-json: what one of our desks is.  where it syncs from, its
::  revision and when that landed, its hash, the kelvins it runs on, the
::  agents its desk.bill starts (and whether each is running), and how many files and bytes
::  it holds (bytes of the stored noun, close to the file size)
::
++  desk-json
  |=  d=desk
  ^-  json
  =/  pk  .^((map desk pike) %gx (bp %hood /kiln/pikes/kiln-pikes))
  =/  p  (~(get by pk) d)
  ?~  p  (pairs:enjs:format ~[here+b+|])
  =/  dp=path  /(scot %p our.bowl)/[d]/(scot %da now.bowl)
  =/  cas  .^(cass:clay %cw dp)
  =/  fs   .^((list path) %ct dp)
  =/  bytes=@ud
    %+  roll  fs
    |=  [f=path n=@ud]
    =/  r  (mule |.(.^(* %cx (weld dp f))))
    ?:  ?=(%| -.r)  n
    (add n ?@(p.r (met 3 p.r) (met 3 (jam p.r))))
  ::  the agents its desk.bill starts, and whether each is running
  ::
  =/  bill=(list dude:gall)
    ?.  .^(? %cu (weld dp /desk/bill))  ~
    .^((list dude:gall) %cx (weld dp /desk/bill))
  =/  ag=(list [dude:gall ?])  (turn bill |=(a=dude:gall [a (running a)]))
  ::  the kernel versions it says it runs on
  ::
  =/  kel=(list weft)
    ?.  .^(? %cu (weld dp /sys/kelvin))  ~
    ~(tap in (waft-to-wefts:clay .^(waft:clay %cx (weld dp /sys/kelvin))))
  =,  enjs:format
  %-  pairs
  :~  here+b+&
      desk+s+d
      zest+s+zest.u.p
      sync+?~(sync.u.p ~ (pairs ~[ship+s+(scot %p ship.u.sync.u.p) desk+s+desk.u.sync.u.p]))
      hash+s+(scot %uv hash.u.p)
      rev+(numb ud.cas)
      updated+?:(=(*@da da.cas) ~ (time da.cas))
      files+(numb (lent fs))
      bytes+(numb bytes)
      :-  %kelvins
      :-  %a
      %+  turn  (sort kel |=([a=weft b=weft] (gth num.a num.b)))
      |=(w=weft s+(crip "{(trip lal.w)} {(scow %ud num.w)}"))
      :-  %blocked
      :-  %a
      %+  turn  ~(tap in wic.u.p)
      |=([l=@tas k=@ud] s+(crip "{(trip l)} {(scow %ud k)}"))
      :-  %agents
      :-  %a
      %+  turn  ag
      |=([a=@tas l=?] (pairs ~[name+s+a live+b+l]))
  ==
::
::  +have-map: desks that are installed and running (kiln zest %live),
::  each with the url its tile opens ('' if it has no ready tile).
::  an uninstalled desk stays in %cd, so that scry can't tell us this.
::
++  have-map
  ^-  (map @tas @t)
  =/  pk  .^((map desk pike) %gx (bp %hood /kiln/pikes/kiln-pikes))
  =/  ch=(map desk charge:docket)
    ?.  (running %docket)  ~
    =/  u  .^(charge-update:docket %gx (bp %docket /charges/charge-update))
    ?.(?=(%initial -.u) ~ initial.u)
  %-  ~(gas by *(map @tas @t))
  %+  murn  ~(tap by pk)
  |=  [d=desk p=pike]
  ^-  (unit [@tas @t])
  ?.  ?=(%live zest.p)  ~
  =/  c  (~(get by ch) d)
  ?~  c  `[d '']
  ?.  ?=(?(%glob %site) -.chad.u.c)  `[d '']
  =*  h  href.docket.u.c
  :+  ~  d
  ?-  -.h
    %glob  (crip "/apps/{(trip base.h)}/")
    %site  (spat path.h)
  ==
::
++  launch-json
  |=  [have=(map @tas @t) d=@tas]
  ^-  json
  =/  u  (~(get by have) d)
  ?~  u  ~
  ?:  =('' u.u)  ~
  s+u.u
::
::  +my-installs: apps we run that kiln syncs from a publisher, with
::  their dockets.  like %hits, desks with no publisher (|new-desk,
::  installed from a file) don't count, so dev desks stay private.
::
++  my-installs
  ^-  (map [ship desk] app-card)
  =/  pk  .^((map desk pike) %gx (bp %hood /kiln/pikes/kiln-pikes))
  =/  ch=(map desk docket:docket)
    ?.  (running %docket)  ~
    =/  u  .^(charge-update:docket %gx (bp %docket /charges/charge-update))
    ?.  ?=(%initial -.u)  ~
    (~(run by initial.u) |=(c=charge:docket docket.c))
  %-  ~(gas by *(map [ship desk] app-card))
  %+  murn  ~(tap by pk)
  |=  [d=desk p=pike]
  ^-  (unit [[ship desk] app-card])
  ?~  sync.p  ~
  ?.  ?=(%live zest.p)  ~
  ?:  =(ship.u.sync.p our.bowl)  ~
  =/  k  (~(get by ch) d)
  :+  ~  [ship desk]:u.sync.p
  ?~  k  [d '' 0x0 '' '']
  %-  bound-card
  :*  title.u.k  info.u.k  color.u.k
      ?~(image.u.k '' u.image.u.k)
      (crip "{(scow %ud major.version.u.k)}.{(scow %ud minor.version.u.k)}.{(scow %ud patch.version.u.k)}")
  ==
::
::  +sync-installs: stamp new installs and retract removed ones, as hits
::
++  sync-installs
  |=  st=state-8
  ^-  (quip card state-8)
  =/  now-have  my-installs
  =|  cards=(list card)
  =/  new  (skip ~(tap by now-have) |=([k=[ship desk] *] (~(has by mine.st) k)))
  |-
  ?^  new
    =/  h=hit  [(sham eny.bowl p.i.new) p.i.new now.bowl & q.i.new]
    %=  $
      new      t.new
      mine.st  (~(put by mine.st) p.i.new [now.bowl id.h])
      hits.st  (add-hit hits.st h)
      cards    ?.(share.st cards [(invent:gossip %sextant-hit !>(h)) cards])
    ==
  =/  gone  (skip ~(tap by mine.st) |=([k=[ship desk] *] (~(has by now-have) k)))
  |-
  ?~  gone  [(flop cards) st]
  =*  k  p.i.gone
  =/  h=hit  [id.q.i.gone k at.q.i.gone | card:(~(gut by hits.st) k *app-hits)]
  %=  $
    gone     t.gone
    mine.st  (~(del by mine.st) k)
    hits.st  (add-hit hits.st h)
    cards    ?.(share.st cards [(invent:gossip %sextant-hit !>(h)) cards])
  ==
::
::  +bound-card: cap what a peer (or publisher) can make us store
::
++  bound-card
  |=  c=app-card
  ^-  app-card
  :*  (end 3^80 title.c)
      (end 3^240 info.c)
      (end 3^3 color.c)
      ?.(=('https://' (end 3^8 image.c)) '' (end 3^400 image.c))
      (end 3^20 version.c)
  ==
::
::  +add-hit: record a hit we heard (or made), within limits
::
++  add-hit
  |=  [hs=(map [ship desk] app-hits) h=hit]
  ^-  (map [ship desk] app-hits)
  ?.  ((sane %tas) desk.app.h)  hs
  =/  cur  (~(get by hs) app.h)
  ?:  &(?=(~ cur) (gte ~(wyt by hs) 2.000))  hs
  =/  ah=app-hits  (fall cur [(bound-card card.h) ~])
  ?:  &(!(~(has by ids.ah) id.h) (gte ~(wyt by ids.ah) 5.000))  hs
  ::  an id that has been retracted stays retracted
  ::
  =/  was  (~(get by ids.ah) id.h)
  ?:  &(?=(^ was) !on.u.was)  hs
  =/  at  ?:((gth at.h now.bowl) now.bowl at.h)
  =.  ids.ah  (~(put by ids.ah) id.h [at on.h])
  =?  card.ah  &(on.h !=('' title.card.h))  (bound-card card.h)
  (~(put by hs) app.h ah)
::
::  +hits-json: per app, installs heard of and when (for trending)
::
++  hits-json
  |=  have=(map @tas @t)
  ^-  json
  :-  %a
  %+  murn  ~(tap by hits)
  |=  [[pub=ship dk=desk] ah=app-hits]
  ^-  (unit json)
  =/  ons=(list @da)
    %+  sort
      (murn ~(val by ids.ah) |=([at=@da on=?] ?.(on ~ `at)))
    gth
  ?~  ons  ~
  =/  c  card.ah
  =,  enjs:format
  :-  ~
  %-  pairs
  :~  ship+s+(scot %p pub)
      desk+s+dk
      n+(numb (lent ons))
      at+a+(turn (scag 200 `(list @da)`ons) time)
      mine+b+(~(has by mine) [pub dk])
      installed+b+(~(has by have) dk)
      launch+(launch-json have dk)
      title+s+?:(=('' title.c) dk title.c)
      info+s+info.c
      color+s+(crip ((x-co:co 6) color.c))
      image+?:(=('' image.c) ~ s+image.c)
      version+s+version.c
  ==
::
::  +to-event: the azimuth changes worth telling people about
::
++  to-event
  |=  d=point-diff
  ^-  (unit ev)
  ?+  +>-.d  ~
    %rift      `[%breach rift.d]
    %keys      `[%keys life.keys.d]
    %sponsor   `[%sponsor sponsor.d]
    %escape    `[%escape to.d]
    %owner     `[%owner address.d]
    %dominion  ?.(?=(%l2 dominion.d) ~ `[%layer2 ~])
  ==
::
++  describe
  |=  e=ev
  ^-  @t
  ?-  -.e
    %breach   (crip "breached (rift {(scow %ud rift.e)})")
    %keys     ?:(=(1 life.e) 'booted for the first time' (crip "changed its keys (life {(scow %ud life.e)})"))
    %sponsor  ?~(to.e 'lost its sponsor' (crip "is now sponsored by {(scow %p u.to.e)}"))
    %escape   ?~(to.e 'cancelled its escape' (crip "asked to escape to {(scow %p u.to.e)}"))
    %owner    'was transferred'
    %layer2   'moved to layer 2'
  ==
::
::  +notify: a Landscape notification about .who (if %hark is running)
::
++  notify
  |=  [who=ship msg=@t]
  ^-  (list card)
  ?.  (running %hark)  ~
  =/  act=hark-action-1
    :*  %new-yarn  &  &
        [~ ~ q.byk.bowl /watch/(scot %p who)]
        ~[[%ship who] ' ' msg]
        /apps/sextant
        ~
    ==
  [%pass /hark %agent [our.bowl %hark] %poke %hark-action-1 !>(act)]~
::
::  +due-watch: a watched ship gets probed every +recheck, no backoff
::
++  due-watch
  |=  who=ship
  ^-  ?
  =/  p  (~(get by probes) who)
  ?~  p  &
  ?:  (in-flight p)  |
  (lth sent.u.p (sub now.bowl ?:(=(1 miss.u.p) retry recheck)))
::
++  events-json
  |=  es=(list event)
  ^-  json
  :-  %a
  %+  turn  es
  |=  e=event
  =,  enjs:format
  %-  pairs
  :~  at+(time at.e)
      ship+s+(scot %p who.e)
      kind+s+(kind who.e)
      what+s+-.what.e
      text+s+(describe what.e)
    ::
      :-  %to
      ?+  -.what.e  ~
        %sponsor  ?~(to.what.e ~ s+(scot %p u.to.what.e))
        %escape   ?~(to.what.e ~ s+(scot %p u.to.what.e))
        %owner    (addr to.what.e)
      ==
  ==
::
::  +owner-json: points where .a is the owner or any proxy
::
++  owner-json
  |=  [a=address =ctx]
  ^-  json
  =/  hits=(list [ship point])
    %+  skim  ~(tap in `(set [ship point])`points:nas)
    |=  [k=ship p=point]
    =*  o  own.p
    ?|  =(a address.owner.o)
        =(a address.management-proxy.o)
        =(a address.spawn-proxy.o)
        =(a address.voting-proxy.o)
        =(a address.transfer-proxy.o)
    ==
  :-  %a
  %+  turn  (sort hits |=([[a=@p *] [b=@p *]] (lth a b)))
  |=  [k=ship p=point]
  =/  base  (ship-json k `p ctx)
  ?>  ?=(%o -.base)
  =*  o  own.p
  :-  %o
  %+  ~(put by p.base)  'roles'
  :-  %a
  %+  murn
    ^-  (list [@tas @ux])
    :~  [%owner address.owner.o]
        [%management address.management-proxy.o]
        [%spawn address.spawn-proxy.o]
        [%voting address.voting-proxy.o]
        [%transfer address.transfer-proxy.o]
    ==
  |=([r=@tas x=@ux] ?.(=(a x) ~ `s+r))
::
::  +saxo: hierarchical chain up to the galaxy (no jael needed)
::
++  saxo
  |=  who=ship
  ^-  (list ship)
  =/  up  (^sein:title who)
  ?:  =(up who)  ~[who]
  [who $(who up)]
::
::  +chain: .who and its current sponsors, up to a galaxy.  comets and
::  moons aren't on azimuth, so they go up by parent.
::
++  chain
  |=  [pos=points who=ship]
  ^-  (list ship)
  =|  out=(list ship)
  =|  n=@ud
  |-
  =.  out  [who out]
  ?:  |(?=(%czar (clan:title who)) (gte n 4))  (flop out)
  =/  pin  (get-point pos who)
  =/  up=ship
    ?.  &(?=(^ pin) has.sponsor.net.u.pin)  (^sein:title who)
    who.sponsor.net.u.pin
  ?:  =(up who)  (flop out)
  $(who up, n +(n))
::
::  +route: the hops a packet climbs from us to .who: up our sponsor
::  chain to where it meets theirs (or to our galaxy), then down theirs
::
++  route
  |=  who=ship
  ^-  (list [ship ?(%us %them %both)])
  =/  pos   points:nas
  =/  us    (chain pos our.bowl)
  =/  them  (chain pos who)
  =/  ts    (silt them)
  =/  up=(list ship)
    =|  acc=(list ship)
    |-
    ?~  us  (flop acc)
    ?:  (~(has in ts) i.us)  (flop [i.us acc])
    $(us t.us, acc [i.us acc])
  =/  m    (rear up)
  =/  met  (~(has in ts) m)
  =/  down=(list ship)
    %-  flop
    ?.  met  them
    (scag (need (find ~[m] them)) them)
  %+  weld
    (turn up |=(s=ship ^-([ship ?(%us %them %both)] [s ?:(&(met =(s m)) %both %us)])))
  (turn down |=(s=ship ^-([ship ?(%us %them %both)] [s %them])))
::
::  +lane-kind: how ames would reach .who: a direct address, only via
::  relays, no address at all (e.g. a galaxy with no dns), or unknown
::
++  lane-kind
  |=  [who=ship =ctx]
  ^-  @t
  ?:  =(who our.bowl)  'self'
  ?:  =(`%known (~(get by peers.ctx) who))
    =/  s  .^(ship-state:ames %ax (bp %$ /peers/(scot %p who)))
    ?.  ?=(%known -.s)  'unknown'
    ?~  route.+.s  'none'
    ?:(direct.u.route.+.s 'direct' 'relayed')
  ?:  =(`%known (~(get by chums.ctx) who))  'mesa'
  'unknown'
::
::  +trace-json: [{ship kind side status last rtt waiting lane}, ...]
::  rtt (ms) is from the last probe, if it has been answered.  a hop that
::  missed this probe reads %dead here, even if it's only the first miss
::
++  trace-json
  |=  who=ship
  ^-  json
  =/  =ctx  get-ctx
  :-  %a
  %+  turn  (route who)
  |=  [hop=ship side=?(%us %them %both)]
  =/  q  (status hop ctx)
  =/  p  (~(get by probes) hop)
  =?  q  &(?=(^ p) (gth sent.u.p got.u.p) !(in-flight p))
    `[%dead got.u.p]
  =,  enjs:format
  %-  pairs
  :~  ship+s+(scot %p hop)
      kind+s+(kind hop)
      side+s+side
      status+?~(q ~ s+kind.u.q)
      last+?~(q ~ ?:(=(*@da last.u.q) ~ (time last.u.q)))
    ::
      :-  %rtt
      ?.  &(?=(^ p) (gth got.u.p sent.u.p))  ~
      (numb (div (mul (sub got.u.p sent.u.p) 1.000) ~s1))
    ::
      waiting+b+(in-flight p)
      lane+s+(lane-kind hop ctx)
  ==
::
++  addr
  |=  a=address
  ^-  json
  ?:  =(0 a)  ~
  s+(crip (weld "0x" ((x-co:co 40) a)))
::
++  ping-json
  |=  who=ship
  ^-  json
  =,  enjs:format
  ?.  (running %vitals)
    (pairs state+s+'unavailable' ~)
  =/  r  .^(result:vitals %gx (bp %vitals /ship/(scot %p who)/vitals-result))
  %-  pairs
  :~  state+s+-.status.r
      result+s+-.p.status.r
      at+?:(=(*@da timestamp.r) ~ (time timestamp.r))
  ==
--
