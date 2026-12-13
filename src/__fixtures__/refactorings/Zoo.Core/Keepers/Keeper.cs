using Zoo.Animals;

namespace Zoo.Keepers;

public class Keeper
{
    public void Greet(Dog dog) { Console.WriteLine(dog.Name); }

    public void Train(Dog dog) { dog.Bark(); }

    public Dog Pick(Dog dog) => dog;

    public void Hand(Dog dog) { Train(dog); }

    public void Listen(Cat cat) { Console.WriteLine(cat.Sound()); }
}
