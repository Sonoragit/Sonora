//! The render worker holds one snapshot. Typing in the filter or switching
//! sort order only sends a query and a revision, never the entire library.
use super::*;
use icu_collator::{
    options::{CollatorOptions, Strength},
    preferences::CollationNumericOrdering,
    Collator, CollatorPreferences,
};
use icu_locale_core::locale;

#[derive(Default)]
pub(super) struct Files {
    tracks: Vec<V>,
    searchable: Vec<String>,
    order: Vec<usize>,
    sorted_by: String,
    info: String,
    revision: Option<u64>,
}

impl Files {
    fn build(tracks: Vec<V>, revision: u64) -> Self {
        let total = tracks.iter().filter_map(|t| t["duration"].as_f64()).sum();
        let info = if tracks.is_empty() {
            String::new()
        } else {
            format!("{} · {}", count(tracks.len() as u64), duration(total))
        };
        let searchable = tracks
            .iter()
            .map(|t| {
                let mut item = String::new();
                for key in ["title", "artist", "album", "genre", "year"] {
                    if key != "title" {
                        item.push(' ');
                    }
                    if t[key].is_number() {
                        let _ = write!(item, "{}", t[key]);
                    } else {
                        item += s(&t[key]);
                    }
                }
                item.to_lowercase()
            })
            .collect();
        Self {
            tracks,
            searchable,
            info,
            revision: Some(revision),
            ..Default::default()
        }
    }

    fn sort(&mut self, field: &str) -> Result<()> {
        if self.sorted_by == field && self.order.len() == self.tracks.len() {
            return Ok(());
        }
        let fields: &[&str] = match field {
            "artist" => &["artist", "album", "title"],
            "album" => &["album", "title"],
            "title" => &["title"],
            _ => &[],
        };
        // Restart from insertion order so ties are stable across sort changes.
        let mut order: Vec<_> = (0..self.tracks.len()).collect();
        if fields.is_empty() {
            let key = if field == "duration" {
                "duration"
            } else {
                "added"
            };
            let value = |i: usize| self.tracks[i][key].as_f64().unwrap_or_default();
            order.sort_by(|&a, &b| value(b).total_cmp(&value(a)));
        } else {
            // Equivalent to Intl.Collator('ru', {numeric:true,sensitivity:'base'}).
            let mut prefs: CollatorPreferences = locale!("ru").into();
            prefs.numeric_ordering = Some(CollationNumericOrdering::True);
            let mut options = CollatorOptions::default();
            options.strength = Some(Strength::Primary);
            let collator =
                Collator::try_new(prefs, options).map_err(|_| "Не удалось настроить сортировку")?;
            order.sort_by(|&a, &b| {
                for &k in fields {
                    let cmp = collator.compare(s(&self.tracks[a][k]), s(&self.tracks[b][k]));
                    if !cmp.is_eq() {
                        return cmp;
                    }
                }
                std::cmp::Ordering::Equal
            });
        }
        self.order = order;
        self.sorted_by = field.to_owned();
        Ok(())
    }

    pub(super) fn render(&mut self, mut data: V) -> Result<V> {
        let revision = data["revision"]
            .as_u64()
            .ok_or("Нет версии списка файлов")?;
        if let V::Array(files) = data["tracks"].take() {
            *self = Self::build(files, revision);
        } else if self.revision != Some(revision) {
            return Err("Список файлов устарел".into());
        }
        self.sort(s(&data["sort"]))?;
        let query = s(&data["query"]).trim().to_lowercase();
        let order: Vec<_> = self
            .order
            .iter()
            .copied()
            .filter(|&i| query.is_empty() || self.searchable[i].contains(&query))
            .collect();
        let mut out = if self.tracks.is_empty() {
            json!({"before":empty("Добавь свою музыку: кнопка «Добавить файлы», папка целиком или просто перетащи файлы в окно.","file")})
        } else if order.is_empty() {
            json!({"before":empty("Ничего не найдено","note")})
        } else {
            row_set(&data, false, order.iter().map(|&i| &self.tracks[i]))
        };
        out["order"] = json!(order);
        out["info"] = json!(self.info);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn russian_numeric_sort_filter_and_stable_ties() {
        let mut files = Files::default();
        let mut request = json!({"revision":1,"sort":"artist","tracks":[
            {"id":1,"artist":"Я","title":"Трек 10","year":2024,"duration":60000,"added":1},
            {"id":2,"artist":"я","title":"Трек 2","genre":"ВОЛНА","duration":1000,"added":2},
            {"id":3,"artist":"А","title":"Трек 3","duration":2000,"added":1}
        ]});
        let page = files.render(request.clone()).unwrap();
        assert_eq!(page["info"], "3 трека · 1:03");
        assert_eq!(page["order"], json!([2, 1, 0]));
        request["tracks"].take();
        for (sort, q, order) in [
            ("added", "", json!([1, 0, 2])),
            ("duration", "", json!([0, 2, 1])),
            ("title", "  трек  ", json!([1, 2, 0])),
            ("title", "волна", json!([1])),
            ("title", "2024", json!([0])),
            ("title", "нет", json!([])),
        ] {
            request["sort"] = json!(sort);
            request["query"] = json!(q);
            assert_eq!(files.render(request.clone()).unwrap()["order"], order);
        }
        request["revision"] = json!(2);
        assert!(files.render(request.clone()).is_err());
        request["tracks"] = json!([]);
        assert_eq!(files.render(request).unwrap()["info"], "");
    }
}
