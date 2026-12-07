require "varar"

# Every acquire and release, in order, for the last example to read. File
# scope on purpose: it must outlive the examples it records.
log = []
houses = 0
collapse_next = false

# A door or a window. Ruby has no disposal protocol, so `use` takes the release
# as a block. The release sees what failed the example through the run
# context. A jammed opening is still logged as released, then raises.
open = lambda do |run, house, name|
  log << "house #{house}: acquire #{name}"
  opening = { house: house, name: name, jammed: false }
  run.use(opening) do |o|
    seen = run.failure
    log << "house #{o[:house]}: release #{o[:name]}#{seen.nil? ? "" : ", seeing: #{seen.message}"}"
    raise "the #{o[:name]} jammed" if o[:jammed]
  end
end

steps(lambda do |run|
  number = houses += 1
  door = open.call(run, number, "door")
  if collapse_next
    collapse_next = false
    raise "house #{number} fell down"
  end
  window = open.call(run, number, "window")
  { door: door, window: window, painted: false }
end) do
  stimulus("I build a house") { |_house| nil }

  stimulus("I build a house with a jammed door") do |house|
    house[:door][:jammed] = true
    nil
  end

  stimulus("I build a house with a jammed door and a jammed window") do |house|
    house[:door][:jammed] = true
    house[:window][:jammed] = true
    nil
  end

  # Replaces the state with a new value holding the same openings.
  stimulus("I paint the house") { |house| house.merge(painted: true) }

  stimulus("The next house falls down while it is built") do |_house|
    collapse_next = true
    nil
  end

  stimulus("The roof falls in") { |_house| raise "the roof fell in" }

  sensor("The house has {int} openings") { |house, _n| [house[:door], house[:window]].length }

  sensor("The log reads:") { |_house, _text| "#{log.join("\n")}\n" }
end
