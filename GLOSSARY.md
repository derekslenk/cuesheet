# Cuesheet

Cuesheet runs a multi-stream OBS broadcast: operators register streamers by team, OBS shows one stream per screen, and a supervisor keeps each stream's feed alive.

## Language

### Teams and streams

**Team**:
A named group of streamers competing together in the event.
_Avoid_: group (that is the team's OBS scene, see below)

**Stream**:
One streamer's live feed, registered under a team with a source URL.
_Avoid_: source, channel

**Role**:
An optional label for the streamer's part in the team, shown on the label.

### OBS layout

**Team scene**:
The OBS scene that holds every stream scene of one team.
_Avoid_: group, group scene

**Stream scene**:
The nested OBS scene for one stream, containing its stream input and its label.
_Avoid_: nested scene, stream group

**Stream input**:
The OBS input that plays a stream's video, fed by the supervisor's relay.
_Avoid_: browser source, media source, OBS source

**Label**:
The name plate drawn over a stream showing its team, streamer and role.
_Avoid_: overlay, text source, name text

**Label renderer**:
The way a label is drawn in OBS: as an HTML page, or as native OBS text and color inputs.

**Screen**:
One of the fixed positions on the broadcast canvas a stream can be shown in.
_Avoid_: slot, cell, position

**Source switcher**:
The OBS input that decides which stream scene a screen currently shows.
_Avoid_: switcher plugin, ss input

**Switcher file**:
The text file per screen that tells the source switcher which stream scene to show.
_Avoid_: text file, screen file

### Feeds

**Supervisor**:
The process that keeps one relay running per enabled stream and restarts it on failure.

**Relay**:
The local feed the supervisor produces from a stream's source URL for its stream input to play.
_Avoid_: pipeline, UDP relay

**Event**:
One broadcast's complete set of teams, streams and settings, selected by an event key.

## Relationships

- A **Team** has many **Streams**; each Stream belongs to one Team
- A **Team** has one **Team scene**; each **Stream** has one **Stream scene** inside it
- A **Stream scene** holds one **Stream input** and one **Label**
- Each **Screen** has one **Source switcher** and one **Switcher file**
- The **Supervisor** runs one **Relay** per enabled **Stream**
