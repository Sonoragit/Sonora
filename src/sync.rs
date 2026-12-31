//! Decide how to follow a room update. Pass positions and track IDs over IPC,
//! never media bytes or a copy of the entire local library.
use super::*;

fn id(v: &V) -> String {
    if v.is_number() {
        v.to_string()
    } else {
        s(v).to_owned()
    }
}

fn position(msg: &V) -> f64 {
    let number = |v: &V| v.as_f64().unwrap_or_default().max(0.);
    let elapsed = if msg["playing"] == true {
        msg["at"]
            .as_f64()
            .map_or(0., |at| (number(&msg["now"]) - at).max(0.))
    } else {
        0.
    };
    number(&msg["pos"]) + elapsed
}
pub fn plan(msg: &V) -> V {
    let mut want = position(msg);
    let diff = (msg["time"].as_f64().unwrap_or_default() - want).abs();
    let target = id(&msg["track"]);
    if target.is_empty() {
        return V::Null;
    }
    let changed = target != id(&msg["current"]);
    let playing = msg["playing"] == true;
    let paused = msg["paused"] == true;
    if msg["tick"] == true {
        return if !changed && playing && !paused && diff > 2500. {
            json!({"seek":want,"quiet":1500})
        } else {
            V::Null
        };
    }
    let local = list(&msg["local"]);
    let incoming = list(&msg["incoming"]);
    // Local files do not take part in shared queue comparisons. Keep their
    // positions when resolving a remote index into an existing mixed queue.
    let linked = local
        .iter()
        .enumerate()
        .filter(|(_, v)| !v.is_null())
        .collect::<Vec<_>>();
    let replace = !incoming.is_empty()
        && !incoming
            .iter()
            .map(id)
            .eq(linked.iter().map(|(_, v)| id(v)));
    let queue = if replace { incoming } else { local };
    let idx = msg["idx"].as_i64().unwrap_or(-1);
    let hint = msg["remoteIdx"].as_u64().and_then(|idx| {
        if replace {
            Some(idx as usize)
        } else {
            linked.get(idx as usize).map(|&(i, _)| i)
        }
    });
    let selected = hint
        .filter(|&i| queue.get(i).is_some_and(|v| id(v) == target))
        .or_else(|| {
            usize::try_from(idx)
                .ok()
                .filter(|&i| queue.get(i).is_some_and(|v| id(v) == target))
        })
        .or_else(|| queue.iter().position(|v| id(v) == target));
    let next = selected.unwrap_or_else(|| (idx.saturating_add(1).max(0) as usize).min(queue.len()));
    let mut action = json!({"idx":next,"replace":replace,"insert":selected.is_none(),"quiet":1500});
    if changed || msg["loaded"] != true {
        if changed {
            if let Some(duration) = msg["duration"].as_f64().filter(|v| *v > 0.) {
                want = want.min((duration - 3000.).max(0.))
            }
        }
        action["load"] = json!(want);
        action["quiet"] = json!(5000);
    } else {
        if diff > 1500. {
            action["seek"] = json!(want)
        }
        if playing == paused {
            action["play"] = json!(playing)
        }
    }
    action
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clock_and_thresholds() {
        let mut msg = json!({"current":1,"track":"1","local":[1],"idx":0,"playing":true,"now":10000,"at":9000,"pos":1000,"time":499,"loaded":true,"paused":true});
        let r = plan(&msg);
        assert_eq!(r["play"], true);
        assert_eq!(r["seek"], 2000.);
        msg["time"] = json!(500);
        assert!(plan(&msg)["seek"].is_null());
        msg["tick"] = json!(true);
        msg["paused"] = json!(false);
        assert!(plan(&msg).is_null());
        msg["now"] = json!(12000);
        assert_eq!(plan(&msg)["seek"], 4000.);
        msg["now"] = json!(8500);
        assert_eq!(position(&msg), 1000.);
    }
    #[test]
    fn mixed_queues_and_repeated_tracks() {
        let mut msg = json!({"current":"z","track":"y","idx":4,"incoming":["y","y","z"],"local":[null,"y","y",null,"z"],"remoteIdx":1,"duration":15000,"pos":14999});
        let action = plan(&msg);
        assert_eq!(action["replace"], false);
        assert_eq!(action["idx"], 2);
        assert_eq!(action["load"], 12000.);
        msg["incoming"] = json!(["x"]);
        let action = plan(&msg);
        assert_eq!(action["replace"], true);
        assert_eq!(action["idx"], 1);
        assert_eq!(action["insert"], true);
    }
}
