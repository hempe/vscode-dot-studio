namespace Zoo.Vehicles;

public class Vehicle
{
    private int _fuel;

    public void Refuel() { _fuel += 10; }

    public void Drive() { Refuel(); }

    public void Honk() { }

    public void Wash() { }
}
