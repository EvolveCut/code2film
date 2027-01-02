// SPDX-License-Identifier: Apache-2.0
// code2film/product.js — studio lighting and lathed packages. Y up, front +Z.
// Dimensions in metres. Supply artwork as a full wrap, front centred at u=.5.
import * as T from 'three'

export function softboxes({ scene, renderer }, { intensity = 1, rotation = 0 } = {}) {
  const room = new T.Scene()
  room.background = new T.Color(.32,.32,.35)
  function panel(x,y,z,w,h,power,tint = 0xffffff) {
    const card = new T.Mesh(new T.PlaneGeometry(w,h), new T.MeshBasicMaterial({
      color: new T.Color(tint).multiplyScalar(power), side: T.DoubleSide, toneMapped:false
    }))
    card.position.set(x,y,z)
    card.lookAt(0,0,0)
    room.add(card)
  }
  panel(-4,2,2,2.4,8,5)
  panel(4,0,-2,1,7,14,0xe5edff)
  panel(-3,0,-4,.5,8,9)
  panel(-1,3,4,.65,.65,40)
  panel(3,-2,3,.38,1,22)
  panel(0,5,0,6,4,6)
  panel(0,-4,1,5,1,2)
  panel(2,0,3,1.4,7,.025)
  const pmrem = new T.PMREMGenerator(renderer)
  const target = pmrem.fromScene(room, .015)
  pmrem.dispose()
  for (const item of room.children) {
    item.geometry.dispose()
    item.material.dispose()
  }
  scene.environment = target.texture
  scene.environmentIntensity = intensity
  scene.environmentRotation.y = rotation
  return () => {
    if (scene.environment === target.texture) scene.environment = null
    target.dispose()
  }
}

// Profile runs from base to lip as [radius,height]. UVs follow actual height,
// so adding bevels never shifts the print. Put the seam behind the product.
export function turned(profile, material, segments = 160) {
  const geometry = new T.LatheGeometry(profile.map(([r,y]) => new T.Vector2(r,y)), segments, -Math.PI)
  const {position,uv} = geometry.attributes
  const ys = profile.map(p => p[1])
  const low = Math.min(...ys), span = Math.max(...ys) - low
  if (span > 0) for (let i=0;i<uv.count;i++) uv.setY(i,(position.getY(i)-low)/span)
  return new T.Mesh(geometry, material)
}

// Beads intersect the cylindrical wall. One draw batch for the water,
// with the opaque printed shell behind it acting as the refraction source.
export function condensation({ radius, height, random, count = 1800 }) {
  const water = new T.MeshPhysicalMaterial({
    transmission:.94, color:0xe7e6ff, ior:1.333, roughness:.035, thickness:radius*.07, specularIntensity:1
  })
  const beads = new T.InstancedMesh(new T.SphereGeometry(1,16,12), water, count)
  const pose = new T.Object3D()
  // Minimum spacing in surface coordinates, including across the wrap seam.
  const columns = 48
  const cell = 2*Math.PI*radius/columns
  const grid = new Map()
  const key = (x,y) => y*columns + (x+columns)%columns
  let placed = 0
  for (let attempt=0;attempt<count*3 && placed<count;attempt++) {
    const a = random()*Math.PI*2
    const r = radius*(.004+.039*random()**5)
    const y = (random()-.5)*height
    const x = radius*Math.sin(a), z = radius*Math.cos(a)
    const col = Math.floor(a*columns/(2*Math.PI)), row = Math.floor(y/cell)
    let clear = true
    for(let j=row-1;j<=row+1;j++) {
      for(let k=col-1;k<=col+1;k++) {
        const near = grid.get(key(k,j))
        if (near?.some(p => (x-p.x)**2+(y-p.y)**2+(z-p.z)**2 < (1.36*(p.r+r))**2)) clear = false
      }
    }
    if (!clear) continue
    const id = key(col,row)
    if (!grid.has(id)) grid.set(id,[])
    grid.get(id).push({x,y,z,r})
    pose.position.set(x,y,z)
    pose.rotation.y = a
    pose.scale.set(r,r*(1+random()*.35),r*.73)
    pose.updateMatrix()
    beads.setMatrixAt(placed++,pose.matrix)
  }
  beads.count = placed
  return beads
}

// Slim beverage can, 58 x 145 mm. Centred at the origin.
export function beverageCan({ map, random, drops = 3000 }) {
  const can = new T.Group()
  const alloy = new T.MeshStandardMaterial({color:0xd8d9de,metalness:1,roughness:.22})
  const enamel = new T.MeshPhysicalMaterial({map,roughness:.36,metalness:.32,clearcoat:.34,clearcoatRoughness:.19})
  function part(name,mesh) {
    mesh.name = name
    can.add(mesh)
    return mesh
  }
  const shell = (name,profile,mat=alloy) => part(name,turned(profile.map(([r,y])=>[r/1000,y/1000]),mat))
  shell('print',[[24,-71],[24.5,-70],[28,-66],[28.8,-64.5],[29,-63],[29,61],[28.85,62.5],[28.3,64],[25.4,68],[25,69],[25,71]],enamel)
  shell('foot',[[0,-67],[17,-68],[21,-71],[21.5,-72.3],[22.5,-72.5],[23.5,-72.3],[24.5,-70]],alloy)
  shell('lid',[[24.9,70],[25.9,70.2],[26.1,71.5],[25.8,72.3],[25.1,72.5],[24.5,72.2],[24,71.6],[23.6,68],[22.6,67.5],[21,69.4],[20,69.7],[0,69.7]])
  function ring(name,y,z,xScale,zScale,wire) {
    const loop = part(name,new T.Mesh(new T.TorusGeometry(.008,wire,12,64),alloy))
    loop.rotation.x = Math.PI/2
    loop.scale.set(xScale,zScale,1)
    loop.position.set(0,y,z)
  }
  ring('score',.0697,.009,1.08,1.02,.00019)
  ring('pull',.0707,-.007,.77,1.12,.0014)
  const tab = part('tab',new T.Mesh(new T.CylinderGeometry(.006,.006,.0009,48),alloy))
  tab.position.set(0,.0704,.001)
  tab.scale.z = .75
  const rivet = part('rivet',new T.Mesh(new T.SphereGeometry(.002,32,12),alloy))
  rivet.position.y = .0707
  rivet.scale.y = .5
  if (drops) part('dew',condensation({radius:.029,height:.121,count:drops,random}))
  return can
}
