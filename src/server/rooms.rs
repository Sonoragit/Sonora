use super::*;
impl Server {
    fn view(&self, rid: &str, me: &str) -> V {
        let r = &self.rooms[rid];
        let chat = list(&r["chat"]);
        json!({"id":rid,"code":r["code"],"name":r["name"],"host":r["host"],"open":r["open"],"created":r["created"],
        "members":self.people(&r["members"],me,12),"state":r["state"],"chat":&chat[chat.len().saturating_sub(60)..]})
    }
    fn broadcast(&mut self, rid: &str, event: &str, data: V) {
        for id in list(&self.rooms[rid]["members"]).to_vec() {
            if self.connections.contains_key(s(&id)) {
                self.push(s(&id), event, data.clone())
            }
        }
    }
    pub(super) fn changed(&mut self, rid: &str) {
        for id in list(&self.rooms[rid]["members"]).to_vec() {
            if self.connections.contains_key(s(&id)) {
                self.push(s(&id), "room", json!({"room":self.view(rid,s(&id))}))
            }
        }
    }
    fn message(&mut self, rid: &str, msg: V) {
        let chat = self.rooms[rid]["chat"].as_array_mut().unwrap();
        chat.push(msg.clone());
        if chat.len() > 120 {
            chat.remove(0);
        }
        self.broadcast(rid, "chat", json!({"roomId":rid,"msg":msg}));
    }
    fn system(&mut self, rid: &str, text: String) {
        let n = num(&self.rooms[rid]["seq"]) + 1;
        self.rooms[rid]["seq"] = json!(n);
        self.message(
            rid,
            json!({"sys":true,"id":format!("{rid}-{n}"),"at":now(),"text":text}),
        )
    }
    pub(super) fn leave(&mut self, id: &str, kicked: bool) {
        let Some(rid) = self.membership.remove(id) else {
            return;
        };
        let r = &mut self.rooms[&rid];
        remove(&mut r["members"], id);
        if list(&r["members"]).is_empty() {
            self.rooms.as_object_mut().unwrap().remove(&rid);
        } else {
            if r["host"] == id {
                r["host"] = r["members"][0].clone()
            }
            let msg = if kicked {
                "Участник удалён из комнаты".to_string()
            } else {
                format!("{} вышел(а) из комнаты", s(&self.db["users"][id]["name"]))
            };
            self.system(&rid, msg);
            self.changed(&rid)
        }
        self.presence(id, true);
    }
    pub(super) fn room(&mut self, me: &str, m: &str, parts: &[&str], a: &V) -> Result<V> {
        let b = &a["body"];
        let name = s(&self.db["users"][me]["name"]);
        match (m, parts) {
            ("GET", ["current"]) => {
                return Ok(self
                    .membership
                    .get(me)
                    .map(|id| self.view(id, me))
                    .unwrap_or_default())
            }
            ("POST", []) => {
                let rid = s(&a["uid"]);
                let mut title = text(&b["name"], 60);
                if title.is_empty() {
                    title = format!("Комната {name}")
                }
                let code = s(&a["code"]);
                if self
                    .rooms
                    .as_object()
                    .unwrap()
                    .values()
                    .any(|r| r["code"] == code)
                {
                    return Err("Повторите создание комнаты".into());
                }
                self.leave(me, false);
                self.rooms[rid] = json!({"id":rid,"code":code,"name":title,"host":me,"open":b["open"]!=false,
                "members":[me],"invited":[],"created":now(),"chat":[],"state":null});
                self.membership.insert(me.into(), rid.into());
                self.presence(me, true);
                return Ok(self.view(rid, me));
            }
            ("POST", ["join"]) => {
                let code = text(&b["code"], 12)
                    .to_ascii_uppercase()
                    .chars()
                    .filter(char::is_ascii_alphanumeric)
                    .collect::<String>();
                let by_id = !s(&b["id"]).is_empty();
                let rid = if by_id {
                    s(&b["id"]).to_owned()
                } else {
                    self.rooms
                        .as_object()
                        .unwrap()
                        .iter()
                        .find(|(_, r)| r["code"] == code)
                        .map(|(k, _)| k.clone())
                        .unwrap_or_default()
                };
                let r = &self.rooms[&rid];
                if r.is_null() {
                    return Err("404:Комната не найдена — проверь код".into());
                }
                if has(&r["members"], me) {
                    return Ok(self.view(&rid, me));
                }
                if by_id
                    && !has(&r["invited"], me)
                    && !list(&r["members"])
                        .iter()
                        .any(|x| has(&self.db["users"][me]["friends"], s(x)))
                {
                    return Err("403:Нужно приглашение или код комнаты".into());
                }
                if list(&r["members"]).len() >= 12 {
                    return Err("В комнате нет мест".into());
                }
                let msg = format!("{name} присоединился(ась)");
                self.leave(me, false);
                self.membership.insert(me.into(), rid.clone());
                add(&mut self.rooms[&rid]["members"], me);
                remove(&mut self.rooms[&rid]["invited"], me);
                self.system(&rid, msg);
                self.changed(&rid);
                self.presence(me, true);
                return Ok(self.view(&rid, me));
            }
            _ => {}
        }
        let Some((&rid, rest)) = parts.split_first() else {
            return Err("404:Не найдено".into());
        };
        let member = has(&self.rooms[rid]["members"], me);
        if (m, rest) == ("POST", &["leave"][..]) {
            if member {
                self.leave(me, false)
            }
            return Ok(json!(true));
        }
        if !member {
            return Err("404:Комната не найдена или ты в ней не состоишь".into());
        }
        match (m, rest) {
            ("POST", ["invite"]) => {
                let id = self.target(b)?;
                let r = &mut self.rooms[rid];
                if !has(&self.db["users"][me]["friends"], &id) {
                    return Err("Позвать можно только друга".into());
                }
                if has(&r["members"], &id) {
                    return Err("Уже в комнате".into());
                }
                add(&mut r["invited"], &id);
                let room = json!({"id":rid,"name":r["name"],"code":r["code"],"count":list(&r["members"]).len()});
                self.push(
                    &id,
                    "invite",
                    json!({"room":room,"from":self.light(me,&id)}),
                );
                Ok(json!(true))
            }
            ("PATCH", []) => {
                let r = &mut self.rooms[rid];
                if r["host"] != me {
                    return Err("403:Это может только хозяин комнаты".into());
                }
                let title = text(&b["name"], 60);
                if !title.is_empty() {
                    r["name"] = json!(title)
                }
                if b["open"].is_boolean() {
                    r["open"] = b["open"].clone()
                }
                if has(&r["members"], s(&b["host"])) {
                    r["host"] = b["host"].clone()
                }
                let kick = s(&b["kick"]);
                if kick != me && has(&r["members"], kick) {
                    self.push(kick, "kicked", json!({"roomId":rid}));
                    self.leave(kick, true)
                } else {
                    self.changed(rid)
                }
                Ok(self.view(rid, me))
            }
            ("POST", ["state"]) => {
                let r = &mut self.rooms[rid];
                if r["open"] == false && r["host"] != me {
                    return Err("403:Управляет только хозяин комнаты".into());
                }
                let prev = &mut r["state"];
                let rev = num(&prev["rev"]) + 1;
                let at = now();
                let update = b["queue"].is_array();
                let mut state = json!({"track":track(&b["track"]),"playing":b["playing"]==true,"pos":b["pos"].as_f64().unwrap_or_default().max(0.0),
                "at":at,"by":me,"idx":b["idx"].as_i64().or_else(||prev["idx"].as_i64()).unwrap_or_default(),"rev":rev,"qrev":num(&prev["qrev"])+u64::from(update)});
                if update {
                    state["queue"] = V::Array(
                        list(&b["queue"])
                            .iter()
                            .take(300)
                            .filter_map(track)
                            .collect(),
                    )
                }
                let mut stored = state.clone();
                if !update {
                    stored["queue"] = if prev["queue"].is_array() {
                        prev["queue"].take()
                    } else {
                        json!([])
                    }
                }
                *prev = stored;
                self.broadcast(rid, "roomState", json!({"roomId":rid,"state":state}));
                Ok(json!({"rev":rev,"at":at}))
            }
            ("POST", ["chat"]) => {
                self.rate(format!("chat:{me}"), 20, 10000)?;
                let text = text(&b["text"], 500);
                if text.is_empty() {
                    return Err("Пустое сообщение".into());
                }
                let u = &self.db["users"][me];
                let msg = json!({"id":a["uid"],"uid":me,"name":u["name"],"avatar":u["avatar"],"color":u["color"],"text":text,"at":now(),"track":track(&b["track"])});
                self.message(rid, msg.clone());
                Ok(msg)
            }
            _ => Err("404:Не найдено".into()),
        }
    }
}
