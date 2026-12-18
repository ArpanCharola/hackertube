# data/

The catalogue seed files. `npm run seed` (or the app's own start-up sync) reads them.

| file                     | headers                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `youtube-channels.csv`   | set, category, name_as_written, channel, handle, url, what_it_covers, confidence, note  |
| `personalities.csv`      | category, name, lane, notes                                                             |
| `instagram-accounts.csv` | set, name_as_written, display_name, handle, url, what_they_post, lane, confidence, note |
| `test-users/*.csv`       | user, platform, creator name, handle/channel id, URL, category, lane, confirmed          |

## What happens to each row

- Rows marked "Not found" or "Check with Arpan", or with no handle and no usable name, are skipped and printed.
- **Lane**: `category` is mapped to one of the seven lanes (Rap/Music to Bars, Comedy to Laughs, Tech to Build, Podcast/Psychology to Mindset, Fitness to Discipline, Sports to Game day, Actors/Movies to Screen). Whatever the category says, it also becomes **topics** on the creator (`Devotional/Bhajan` gives "Devotional" and "Bhajan"), so creators outside the seven lanes are still found by interest.
- Each YouTube handle is turned into a channel id with `channels.list?forHandle` (needs `YOUTUBE_API_KEY`), then recent uploads are loaded. `search.list` is never used.
- **Instagram** accounts are stored and can be followed, but have no videos until an Instagram token is added.

## test-users

One row per follow. `user` is a name like `claude7` (the account is `claude7@hackertube.test`). `lane` can be one of the seven lanes or anything else (a non-lane value becomes an interest). Rows whose `confirmed` is no/false are skipped. `npm run load-users` creates the accounts; running it again changes nothing.
