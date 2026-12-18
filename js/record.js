function checkForm() {
  var x = document.forms["search"]["find"].value;
  if (x == "") return false;
  return true;
}

function create_by_event(event, event_id, element) {
  event.preventDefault();
  fetch(api_url(`/api/dvr/entry/create_by_event?event_id=${event_id}${dvr_config_query()}`), fetch_opts()).then(function(response) {
    if (response.ok) {
      const outer = element.parentNode;
      outer.removeChild(outer.childNodes[0]);
      const a = document.createElement("a");
      a.title = "Remove scheduled recording";
      a.href = "channels.html"
      a.onclick = event => {delete_new_event(event, event_id, outer)};
      const img = document.createElement("img");
      img.src = "images/rec.png";
      a.appendChild(img);
      outer.appendChild(a);
    }
  });
}

function create_by_series(event, event_id, element) {
  event.preventDefault();
  fetch(api_url(`/api/dvr/autorec/create_by_series?event_id=${event_id}${dvr_config_query()}`), fetch_opts()).then(function(response) {
    if (response.ok) {
      const outer = element.parentNode;
      outer.removeChild(outer.childNodes[0]);
      outer.previousSibling.removeChild(outer.previousSibling.childNodes[0]);
      const a = document.createElement("a");
      a.title = "Remove series link";
      a.href = "channels.html"
      a.onclick = event => {delete_new_series(event, event_id, outer)};
      const img = document.createElement("img");
      img.src = "images/rec.png";
      a.appendChild(img);
      outer.appendChild(a);
    }
  });
}

function delete_by_event(event, title, uuid, element) {
  event.preventDefault();
  if (confirm(`Delete timer "${title}"?`)) {
    fetch(api_url(`/api/dvr/entry/cancel?uuid=${uuid}`), fetch_opts()).then(function(response) {
      if (response.ok) {
        let outer = element.parentNode;
        outer.removeChild(outer.childNodes[0]);
        let a = document.createElement("a");
        a.title = "Record";
        a.href = "channels.html"
        let img = document.createElement("img");
        img.src = "images/rec_button1.png";
        a.appendChild(img);
        outer.appendChild(a);
      }
    });
  }
}

function delete_by_series(event, title, uuid, element) {
  event.preventDefault();
  if (confirm(`Delete series link "${title}"?`)) {
    fetch(api_url(`/api/idnode/delete?uuid=${uuid}`), fetch_opts()).then(function(response) {
      if (response.ok) {
        var outer = element.parentNode;
        outer.removeChild(outer.childNodes[0]);
        var img = document.createElement("img");
        img.src = "images/rec_buttonS.png";
        outer.appendChild(img);
      }
    });
  }
}

async function delete_new_event(event, event_id, outer) {
  event.preventDefault();
  let entry = await get_timer_by_id(event_id);
  let uuid = entry.uuid;
  let title = htmlspecialchars(entry.disp_title);
  if (confirm(`Delete timer "${title}"?`)) {
    await fetch(api_url(`/api/dvr/entry/cancel?uuid=${uuid}`), fetch_opts()).then(function(response) {
      if (response.ok) {
        outer.removeChild(outer.childNodes[0]);
        const a = document.createElement("a");
        a.title = "Record";
        a.href = "channels.html"
        const img = document.createElement("img");
        img.src = "images/rec_button1.png";
        a.appendChild(img);
        outer.appendChild(a);
      }
    });
  }
}

async function delete_new_series(event, event_id, outer) {
  event.preventDefault();
  let entry = await get_timer_by_id(event_id);
  let autorec = entry.autorec;
  let title = htmlspecialchars(entry.autorec_caption);
  if (confirm(`Delete series link "${title}"?`)) {
    fetch(api_url(`/api/idnode/delete?uuid=${autorec}`), fetch_opts()).then(function(response) {
      if (response.ok) {
        outer.removeChild(outer.childNodes[0]);
        let a = document.createElement("a");
        a.title = "Record series";
        a.href = "channels.html"
        let img = document.createElement("img");
        img.src = "images/rec_buttonS.png";
        a.appendChild(img);
        outer.appendChild(a);
        a = document.createElement("a");
        a.title = "Record";
        img = document.createElement("img");
        img.src = "images/rec_button1.png";
        a.appendChild(img);
        outer.previousSibling.appendChild(a);
      }
    });
  }
}
