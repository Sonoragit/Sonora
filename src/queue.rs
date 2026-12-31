//! Queue operations exchange positions, never the audio, artwork or track
//! objects. Position identity allows two entries for the same recording.
use super::*;

fn shuffle(items: &mut [usize], mut seed: u64) {
    // SplitMix64 for repeatable Fisher-Yates permutations in tests.
    for i in (1..items.len()).rev() {
        seed = seed.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = seed;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^= z >> 31;
        let j = ((z as u128 * (i + 1) as u128) >> 64) as usize;
        items.swap(i, j)
    }
}
fn source(meta: &V) -> V {
    if !meta.is_object() {
        return json!({"title":"Подборка"});
    }
    let open = if meta["key"] == "lib" {
        json!({"lib":meta["id"].as_str().map(str::to_owned).unwrap_or_else(||meta["id"].to_string())})
    } else if meta["kind"] == "files" {
        json!({"view":"files"})
    } else if !s(&meta["vk"]).is_empty() {
        json!({"vk":meta["vk"]})
    } else if !s(&meta["url"]).is_empty() {
        json!({"url":meta["url"]})
    } else {
        V::Null
    };
    let title = s(&meta["title"]);
    json!({"title":if title.is_empty(){"Плейлист"}else{title},"artwork":meta["artwork"],"open":open})
}
pub fn apply(a: &V) -> Result<V> {
    let op = s(&a["action"]);
    let len = num(&a["len"]) as usize;
    let flags = list(&a["flags"]);
    if len > 1000000 || flags.len() > 1000000 {
        return Err("Слишком длинная очередь".into());
    }
    let mut idx = num(&a["idx"]) as usize;
    if idx >= len && len != 0 {
        return Err("Позиция в очереди изменилась".into());
    }
    let pos = num(&a["pos"]) as usize;
    let seed = num(&a["seed"]);
    let shuffled = a["shuffle"] == true;
    let mut out = json!({});
    match op {
        "play" => {
            let mut queue = flags
                .iter()
                .enumerate()
                .filter_map(|(i, f)| {
                    let allowed = f != 0 && (a["skip"] != true || f != 2 || pos == i);
                    allowed.then_some(i)
                })
                .collect::<Vec<_>>();
            if queue.is_empty() {
                return Err("В этом списке нет доступных для прослушивания треков".into());
            }
            out["source"] = source(&a["meta"]);
            out["artIndex"] = json!(queue[0]);
            out["original"] = json!(queue);
            idx = queue.iter().position(|&i| i == pos).unwrap_or(0);
            if shuffled {
                queue.swap(idx, 0);
                shuffle(&mut queue[1..], seed);
                idx = 0;
            }
            out["order"] = json!(queue);
            out["effect"] = json!("load");
        }
        "append" | "insert" => {
            let items = flags
                .iter()
                .enumerate()
                .filter_map(|(i, f)| (f != 0 || (op == "insert" && len > 0)).then_some(i))
                .collect::<Vec<_>>();
            if items.is_empty() {
                return Ok(V::Null);
            }
            let at = if op == "insert" && len > 0 {
                idx + 1
            } else {
                len
            };
            out["insert"] = json!({"at":at,"items":items});
            if len == 0 {
                idx = 0;
                out["source"] = json!({"title":"Очередь"});
                out["artIndex"] = json!(items[0]);
                out["effect"] = json!("load")
            }
            out["message"] = json!(if op == "insert" && len > 0 {
                "Будет следующим".into()
            } else if items.len() == 1 {
                "Добавлено в очередь".into()
            } else {
                format!("В очередь добавлено: {}", items.len())
            });
        }
        "remove" => {
            if pos >= len {
                return Ok(V::Null);
            }
            if pos == idx {
                return Ok(json!({"message":"Этот трек сейчас играет"}));
            }
            if pos < idx {
                idx -= 1
            }
            out["remove"] = json!(pos)
        }
        "move" => {
            let to = num(&a["to"]) as usize;
            if pos >= len || to >= len || to == pos {
                return Ok(V::Null);
            }
            let mut order = (0..len).collect::<Vec<_>>();
            let item = order.remove(pos);
            order.insert(to - usize::from(to > pos), item);
            idx = order.iter().position(|&i| i == idx).unwrap_or(0);
            out["order"] = json!(order)
        }
        "clear" => {
            let order = if len == 0 { vec![] } else { vec![idx] };
            return Ok(json!({"order":order,"original":order,"idx":if len==0{-1}else{0}}));
        }
        "shuffle" | "reshuffle" => {
            if op == "reshuffle" && len < 3 {
                return Ok(V::Null);
            }
            let mut order = (0..len).collect::<Vec<_>>();
            if op == "shuffle" {
                out["shuffle"] = json!(!shuffled);
                out["message"] = json!(if shuffled {
                    "Перемешивание выключено"
                } else {
                    "Перемешивание включено"
                });
                if !shuffled {
                    out["original"] = json!(order)
                }
            } else {
                out["message"] = json!("Порядок перемешан")
            }
            if op == "shuffle" && shuffled {
                let original = list(&a["original"]);
                if original.len() == len {
                    order.sort_by_key(|&i| num(&original[i]));
                    idx = order.iter().position(|&i| i == idx).unwrap_or(0);
                }
            } else if idx + 1 < len {
                shuffle(&mut order[idx + 1..], seed)
            }
            out["order"] = json!(order)
        }
        "repeat" => {
            let (mode, msg) = match s(&a["repeat"]) {
                "off" => ("all", "Повтор очереди"),
                "all" => ("one", "Повтор трека"),
                _ => ("off", "Повтор выключен"),
            };
            out["repeat"] = json!(mode);
            out["message"] = json!(msg)
        }
        "next" | "prev" | "select" => {
            if len == 0 {
                return Ok(V::Null);
            }
            let auto = a["auto"] == true;
            let effect = if op == "select" {
                if pos >= len {
                    return Ok(V::Null);
                }
                idx = pos;
                "load"
            } else if op == "prev" {
                if idx == 0 || a["restart"] == true {
                    "rewind"
                } else {
                    idx -= 1;
                    "load"
                }
            } else if auto && a["repeat"] == "one" {
                "replay"
            } else if auto && a["sleep"] == true {
                "sleep"
            } else if idx + 1 < len {
                idx += 1;
                "load"
            } else if !auto || a["repeat"] == "all" {
                idx = 0;
                if shuffled && len > 2 {
                    let mut order = (0..len).collect::<Vec<_>>();
                    shuffle(&mut order, seed);
                    out["order"] = json!(order)
                }
                "load"
            } else {
                "stop"
            };
            out["effect"] = json!(effect)
        }
        _ => return Err("Неизвестная команда очереди".into()),
    }
    out["idx"] = if len == 0 && out["effect"] != "load" {
        json!(-1)
    } else {
        json!(idx)
    };
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn playlist_start() {
        let r =
            apply(&json!({"action":"play","flags":[1,2,1,0,2],"pos":4,"skip":true,"shuffle":true}))
                .unwrap();
        assert_eq!(r["order"][0], 4);
        assert_eq!(r["original"], json!([0, 2, 4]));
        assert_eq!(r["idx"], 0);
    }
    #[test]
    fn transitions() {
        let mut a = json!({"action":"next","auto":true,"idx":2,"len":3,"repeat":"off"});
        assert_eq!(apply(&a).unwrap()["effect"], "stop");
        a["repeat"] = json!("one");
        assert_eq!(apply(&a).unwrap()["effect"], "replay");
        a["repeat"] = json!("all");
        assert_eq!(apply(&a).unwrap()["idx"], 0);
        a["sleep"] = json!(true);
        assert_eq!(apply(&a).unwrap()["effect"], "sleep");
        a["action"] = json!("prev");
        assert_eq!(apply(&a).unwrap()["idx"], 1);
    }
    #[test]
    fn keep_current_entry() {
        let r =
            apply(&json!({"action":"shuffle","shuffle":true,"len":3,"idx":1,"original":[2,0,1]}))
                .unwrap();
        assert_eq!(r["order"], json!([1, 2, 0]));
        assert_eq!(r["idx"], 0);
        let r = apply(&json!({"action":"move","len":4,"idx":2,"pos":0,"to":3})).unwrap();
        assert_eq!(r["order"], json!([1, 2, 0, 3]));
        assert_eq!(r["idx"], 1)
    }
}
